//! Project routes: create (from a GitHub repo), list, inspect, env vars,
//! deploy tokens, domains.

use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::Json;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::LazyLock;

use runway_core::deploy;
use runway_core::models::{DeployToken, Deployment, Domain, Environment, Project};
use runway_core::slugify::token_hex;

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// `analytics_snippet`/`analytics_meta` are injected verbatim into every
/// deployed HTML page. Project writers already control the deployed code
/// itself, so the ceiling here is `<script>` and verification `<meta>`
/// tags — anything else (forms, meta refresh, iframes, stray markup)
/// is refused at every config write path.
fn validate_analytics_config(config: &Value) -> ApiResult<()> {
    static SCRIPT_BLOCK: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r#"(?is)<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?</script\s*>"#).ok()
    });
    static META_TAG: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            r#"(?is)<meta\s+(?:name\s*=\s*"[^"<>]*"\s+content\s*=\s*"[^"<>]*"|content\s*=\s*"[^"<>]*"\s+name\s*=\s*"[^"<>]*")\s*/?>"#,
        )
        .ok()
    });
    let (Some(script_block), Some(meta_tag)) = (SCRIPT_BLOCK.as_ref(), META_TAG.as_ref()) else {
        return Err(ApiError::internal("analytics validation regex unavailable"));
    };

    if let Some(s) = config
        .get("analytics_snippet")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        if s.len() > 16 * 1024 {
            return Err(ApiError::bad_request("analytics_snippet exceeds 16 KiB"));
        }
        if !script_block.is_match(s) || !script_block.replace_all(s, "").trim().is_empty() {
            return Err(ApiError::bad_request(
                "analytics_snippet must contain only <script> tags",
            ));
        }
    }
    if let Some(s) = config
        .get("analytics_meta")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        if s.len() > 4096 {
            return Err(ApiError::bad_request("analytics_meta exceeds 4 KiB"));
        }
        if !meta_tag.replace_all(s, "").trim().is_empty() {
            return Err(ApiError::bad_request(
                "analytics_meta must contain only <meta name= content=> tags",
            ));
        }
    }
    Ok(())
}

/// Projects the user can see, narrowed to one project when a
/// project-scoped API key is calling.
pub(crate) async fn user_projects_scoped(
    state: &AppState,
    user_id: i64,
    project_id: Option<&str>,
) -> ApiResult<Vec<Project>> {
    Ok(sqlx::query_as::<_, Project>(
        "SELECT p.* FROM project p
         JOIN team_member tm ON tm.team_id = p.team_id
         WHERE tm.user_id = $1 AND p.status = 'active'
           AND ($2::text IS NULL OR p.id = $2)
         ORDER BY p.created_at DESC",
    )
    .bind(user_id)
    .bind(project_id)
    .fetch_all(&state.db)
    .await?)
}

pub(super) async fn primary_domains(
    state: &AppState,
    ids: &[&str],
) -> ApiResult<HashMap<String, String>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT DISTINCT ON (d.project_id) d.project_id, d.hostname
         FROM domain d JOIN project p ON p.id = d.project_id
         WHERE d.project_id = ANY($1) AND d.status = 'active' AND d.type = 'route'
           AND COALESCE(NULLIF(d.environment_id, ''), 'prod') = 'prod'
         ORDER BY d.project_id, COALESCE(d.hostname = p.config->>'primary_domain', false) DESC,
           (d.hostname LIKE 'www.%') ASC, d.id",
    )
    .bind(ids)
    .fetch_all(&state.db)
    .await?;
    Ok(rows.into_iter().collect())
}

pub(super) fn project_primary_url(
    state: &AppState,
    project: &Project,
    domain: Option<&String>,
) -> String {
    domain
        .map(|host| format!("{}://{host}", state.settings.url_scheme))
        .unwrap_or_else(|| project.url(&state.settings))
}

#[derive(Deserialize)]
pub struct SiteToolbarQuery {
    origin: String,
}

pub async fn site_toolbar(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<SiteToolbarQuery>,
) -> ApiResult<Response> {
    if !id
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err(ApiError::not_found("project"));
    }
    let project = accessible_project(&state, user.user.id, &id).await?;
    let origin = reqwest::Url::parse(&query.origin)
        .map_err(|_| ApiError::bad_request("invalid site origin"))?;
    let host = origin
        .host_str()
        .filter(|host| {
            host.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
        })
        .ok_or_else(|| ApiError::bad_request("invalid site origin"))?;
    if origin.scheme() != state.settings.url_scheme
        || !matches!(origin.scheme(), "http" | "https")
        || origin.port().is_some()
        || origin.origin().ascii_serialization() != query.origin
    {
        return Err(ApiError::bad_request("invalid site origin"));
    }

    if !crate::routes::host::host_allowed_for_project(&state, &project, host).await? {
        return Err(ApiError::forbidden(
            "site origin is not an active project domain",
        ));
    }

    let project_path = format!("/projects/{}", project.id);
    let html = format!(
        r#"<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Runway site toolbar</title>
<style>
body{{margin:0;color:#efefed;font:600 13px system-ui,sans-serif}}
nav{{display:flex;align-items:center;justify-content:center;gap:3px;padding:4px;
background:#1d1d1c;border:1px solid #3a3a36;border-radius:12px}}
a{{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 10px;
border-radius:8px;color:inherit;text-decoration:none;white-space:nowrap}}
a:hover,a:focus-visible{{background:#30302d}}
img{{width:19px;height:19px}}
</style>
<nav aria-label="Runway site toolbar">
<a href="{project_path}" target="_blank" rel="noopener noreferrer"><img src="/runway-mark-white.svg" alt="">Runway</a>
<a href="{project_path}?tab=deployments" target="_blank" rel="noopener noreferrer">Deployments</a>
<a href="{project_path}?tab=speed" target="_blank" rel="noopener noreferrer">Speed insights</a>
</nav>
<script src="/runway-toolbar.js" data-parent-origin="{site_origin}"></script></html>"#,
        site_origin = query.origin,
    );
    let mut response = Html(html).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    let policy = HeaderValue::from_str(&format!(
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; \
         base-uri 'none'; form-action 'none'; frame-ancestors {}",
        query.origin
    ))
    .map_err(ApiError::internal)?;
    response
        .extensions_mut()
        .insert(crate::SiteToolbarPolicy(policy));
    Ok(response)
}

/// Load a project the user can access (membership on its team).
pub(crate) async fn accessible_project(
    state: &AppState,
    user_id: i64,
    id: &str,
) -> ApiResult<Project> {
    let project: Option<Project> = sqlx::query_as(
        "SELECT p.* FROM project p
         JOIN team_member tm ON tm.team_id = p.team_id
         WHERE tm.user_id = $1 AND p.id = $2 AND p.status != 'deleted'",
    )
    .bind(user_id)
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    project.ok_or_else(|| ApiError::not_found("project"))
}

/// devpush `get_access(role, "creator")` — owner/admin always pass; a
/// plain member passes only for a project they created. Mutating
/// project settings routes use this.
pub(crate) async fn accessible_project_writer(
    state: &AppState,
    user_id: i64,
    id: &str,
) -> ApiResult<Project> {
    let project = accessible_project(state, user_id, id).await?;
    let role: Option<String> =
        sqlx::query_scalar("SELECT role FROM team_member WHERE team_id = $1 AND user_id = $2")
            .bind(&project.team_id)
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    let allowed = match role.as_deref() {
        Some("owner" | "admin") => true,
        _ => project.created_by_user_id == Some(user_id),
    };
    if !allowed {
        return Err(ApiError::forbidden(
            "project settings require a creator role",
        ));
    }
    Ok(project)
}

async fn default_team_id(state: &AppState, user: &runway_core::models::User) -> ApiResult<String> {
    if let Some(id) = &user.default_team_id {
        return Ok(id.clone());
    }
    let team: Option<(String,)> =
        sqlx::query_as("SELECT team_id FROM team_member WHERE user_id = $1 ORDER BY id LIMIT 1")
            .bind(user.id)
            .fetch_optional(&state.db)
            .await?;
    team.map(|t| t.0)
        .ok_or_else(|| ApiError::bad_request("user has no team"))
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

pub async fn list(
    user: AuthUser,
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
) -> ApiResult<Response> {
    let cache_key = format!(
        "projects:{}:{}",
        user.user.id,
        user.cache_identity()
    );
    if let Some(resp) = crate::routes::api::cached_etag_response(&state, &cache_key, &headers) {
        return Ok(resp);
    }
    let generation = runway_core::events::revision();
    let projects = user_projects_scoped(&state, user.user.id, user.project_scope()).await?;
    let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
    let (latest, primary) = if ids.is_empty() {
        (Vec::new(), HashMap::new())
    } else {
        tokio::try_join!(
            async {
                sqlx::query_as::<_, Deployment>(
                    "SELECT DISTINCT ON (project_id) * FROM deployment \
                                     WHERE project_id = ANY($1) \
                                     ORDER BY project_id, created_at DESC",
                )
                .bind(&ids)
                .fetch_all(&state.db)
                .await
                .map_err(crate::error::ApiError::from)
            },
            primary_domains(&state, &ids),
        )?
    };
    let latest_by_project: std::collections::HashMap<&str, &Deployment> =
        latest.iter().map(|d| (d.project_id.as_str(), d)).collect();
    let items: Vec<Value> = projects
        .iter()
        .map(|p| {
            json!({
                "id": p.id,
                "team_id": p.team_id,
                "name": p.name,
                "slug": p.slug,
                "has_avatar": p.has_avatar,
                "url": p.url(&state.settings),
                "primary_url": project_primary_url(&state, p, primary.get(&p.id)),
                "repo_provider": p.repo_provider,
                "repo_full_name": p.repo_full_name,
                "repo_branch": p.repo_branch,
                "repo_status": p.repo_status,
                "preset": p.config.get("preset"),
                "environments": p.environments,
                "created_at": p.created_at,
                "latest_deployment": latest_by_project.get(p.id.as_str()).map(|d| json!({
                    "id": d.id,
                    "status": d.status,
                    "computed_status": d.computed_status(),
                    "conclusion": d.conclusion,
                    "commit_sha": d.commit_sha,
                    "commit_meta": d.commit_meta,
                    "branch": d.branch,
                    "environment_id": d.environment_id,
                    "created_at": d.created_at,
                    "concluded_at": d.concluded_at,
                })),
            })
        })
        .collect();
    crate::routes::api::store_etag_response(
        &state,
        cache_key,
        generation,
        &headers,
        &json!({ "projects": items }),
    )
}

#[derive(Deserialize)]
pub struct CreateProject {
    pub name: String,
    /// Provider: `github` (default) | `github_enterprise` | `gitea` |
    /// `forgejo` | `gitlab` | `bitbucket` | `upload` (local directory,
    /// no remote — source arrives per-deployment via tarball upload).
    pub provider: Option<String>,
    /// GitHub repo numeric id (github providers). Gitea/GitLab resolve
    /// the id from `repo_full_name` via the connection.
    pub repo_id: Option<i64>,
    /// e.g. "acme/site".
    pub repo_full_name: String,
    /// GitHub installation id (github providers only).
    pub installation_id: Option<i64>,
    /// gitea/gitlab connection id (from `POST /api/v1/git/{p}/connect`).
    pub connection_id: Option<i64>,
    /// Production branch (default "main").
    pub branch: Option<String>,
    /// Preset slug (e.g. "nextjs"); merged into config.
    pub preset: Option<String>,
    /// Extra config map (build/start commands, port, root_directory...).
    pub config: Option<Value>,
}

/// Stamp a detected preset's runner fields into a config map. Shared by
/// creation-time detection (git providers) and upload-deploy detection.
pub(crate) fn apply_preset(config: &mut Value, preset: &'static runway_core::presets::Preset) {
    if !config.is_object() {
        *config = json!({});
    }
    let Some(obj) = config.as_object_mut() else {
        return;
    };
    obj.entry("runner".to_string())
        .or_insert_with(|| preset.runner.into());
    obj.entry("build_command".to_string())
        .or_insert_with(|| preset.build_command.into());
    obj.entry("start_command".to_string())
        .or_insert_with(|| preset.start_command.into());
    obj.entry("port".to_string())
        .or_insert_with(|| preset.port.into());
    if let Some(output_dir) = preset.output_dir {
        obj.entry("output_directory".to_string())
            .or_insert_with(|| output_dir.into());
        obj.entry("spa_fallback".to_string())
            .or_insert_with(|| preset.spa_fallback.into());
    }
    obj.entry("preset".to_string())
        .or_insert_with(|| preset.slug.into());
}

pub async fn create(
    user: AuthUser,
    State(state): State<AppState>,
    Json(body): Json<CreateProject>,
) -> ApiResult<Response> {
    let provider = body.provider.as_deref().unwrap_or("github");
    let team_id = default_team_id(&state, &user.user).await?;
    let branch = body.branch.clone().unwrap_or_else(|| "main".into());

    // Resolve the runner image up front so bad presets fail fast.
    let mut config = body.config.unwrap_or_else(|| json!({}));
    if let Some(preset_slug) = &body.preset {
        let preset = runway_core::presets::preset(preset_slug)
            .ok_or_else(|| ApiError::bad_request("unknown preset"))?;
        apply_preset(&mut config, preset);
    }

    // Verify repo access + resolve repo_id/base_url per provider.
    let mut repo_id = body.repo_id.unwrap_or(0);
    let mut repo_base_url = "https://github.com".to_string();
    let mut gitea_connection_id: Option<i64> = None;
    let mut gitlab_connection_id: Option<i64> = None;
    let mut bitbucket_connection_id: Option<i64> = None;
    let mut root_files: Vec<String> = Vec::new();
    let mut package_json: Option<String> = None;

    match provider {
        // Local-directory projects: no remote to verify — the source
        // arrives per-deployment via tarball upload (`runway deploy`).
        "upload" => {
            repo_base_url = String::new();
        }
        "github" | "github_enterprise" => {
            let gh = state.github.if_configured().ok_or_else(|| {
                ApiError::bad_request(
                    "repo-bound projects need a GitHub App — register one in \
                         Settings → GitHub App, or use `runway create` for \
                         upload-based deploys",
                )
            })?;
            let installation_id = body.installation_id.ok_or_else(|| {
                ApiError::bad_request("installation_id required for github projects")
            })?;
            let token = gh
                .installation_token(&state.db, &state.crypto, installation_id)
                .await
                .map_err(|e| ApiError::bad_request(format!("installation token failed: {e}")))?;
            let repo = gh
                .repository(&token, repo_id)
                .await
                .map_err(|_| ApiError::bad_request("repository not accessible via installation"))?;
            if provider == "github_enterprise" {
                repo_base_url = state
                    .settings
                    .github_api_url
                    .trim_end_matches("/api/v3")
                    .to_string();
                let _ = repo;
            }
            if body.preset.is_none() && config.get("runner").is_none() {
                if let Ok(files) = gh.repo_files(&token, &body.repo_full_name, &branch).await {
                    root_files = files;
                    if root_files.iter().any(|f| f == "package.json") {
                        package_json = gh
                            .file_text(&token, &body.repo_full_name, "package.json")
                            .await
                            .ok()
                            .flatten();
                    }
                }
            }
        }
        p @ ("gitea" | "forgejo" | "gitlab" | "bitbucket") => {
            let conn_id = body
                .connection_id
                .ok_or_else(|| ApiError::bad_request("connection_id required"))?;
            let conn = runway_core::git_providers::connection(&state.db, &state.crypto, p, conn_id)
                .await?
                .ok_or_else(|| ApiError::bad_request("connection not found"))?;
            let client = runway_core::git_providers::Client::new(p, conn);
            let repo = client
                .repository(&body.repo_full_name)
                .await
                .map_err(|_| ApiError::bad_request("repository not accessible via connection"))?;
            repo_id = repo["id"].as_i64().unwrap_or(0);
            // Bitbucket Cloud: API lives at api.bitbucket.org but clones
            // go to bitbucket.org. A non-default base_url (Bitbucket
            // Server-style) serves both API and git from the same host.
            repo_base_url = if p == "bitbucket" {
                if client.conn.base_url == "https://api.bitbucket.org" {
                    "https://bitbucket.org".into()
                } else {
                    client.conn.base_url.clone()
                }
            } else {
                client.conn.base_url.clone()
            };
            match p {
                "gitea" | "forgejo" => gitea_connection_id = Some(conn_id),
                "gitlab" => gitlab_connection_id = Some(conn_id),
                _ => bitbucket_connection_id = Some(conn_id),
            }
            if body.preset.is_none() && config.get("runner").is_none() {
                if let Ok(files) = client.list_root_files(&body.repo_full_name, &branch).await {
                    let pj = if files.iter().any(|f| f == "package.json") {
                        let (owner, name) =
                            body.repo_full_name.rsplit_once('/').unwrap_or(("", ""));
                        client
                            .file_text(owner, name, "package.json", &branch)
                            .await
                            .ok()
                            .flatten()
                    } else {
                        None
                    };
                    package_json = pj;
                    root_files = files;
                }
            }
        }
        _ => {
            return Err(ApiError::bad_request(format!(
                "provider '{provider}' not supported"
            )))
        }
    }

    // Auto-detect framework when neither preset nor explicit runner given.
    if body.preset.is_none() && config.get("runner").is_none() && !root_files.is_empty() {
        let refs: Vec<&str> = root_files.iter().map(String::as_str).collect();
        if let Some(preset) = runway_core::presets::detect(&refs, package_json.as_deref()) {
            apply_preset(&mut config, preset);
            runway_core::presets::adjust_for_pm(
                &mut config,
                runway_core::presets::package_manager(&refs),
            );
        } else if root_files.iter().any(|f| f == "Dockerfile") {
            // No framework matched but the repo ships a Dockerfile —
            // build it directly (docker build, image CMD serves).
            if let Some(obj) = config.as_object_mut() {
                obj.entry("dockerfile_path".to_string())
                    .or_insert_with(|| "Dockerfile".into());
            }
        }
    }

    validate_analytics_config(&config)?;
    let id = token_hex(16);
    let environments = json!([Environment::production(&branch)]);
    let project: Project = sqlx::query_as(
        "INSERT INTO project (
            id, team_id, name, description, repo_provider, repo_id, repo_full_name,
            repo_base_url, repo_branch, github_installation_id,
            gitea_connection_id, gitlab_connection_id, bitbucket_connection_id,
            config, environments, created_by_user_id
        ) VALUES ($1,$2,$3,'',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        RETURNING *",
    )
    .bind(&id)
    .bind(&team_id)
    .bind(&body.name)
    .bind(provider)
    .bind(repo_id)
    .bind(&body.repo_full_name)
    .bind(&repo_base_url)
    .bind(&branch)
    .bind(body.installation_id)
    .bind(gitea_connection_id)
    .bind(gitlab_connection_id)
    .bind(bitbucket_connection_id)
    .bind(&config)
    .bind(&environments)
    .bind(user.user.id)
    .fetch_one(&state.db)
    .await?;

    let mut project = project;
    let team_slug: String = sqlx::query_scalar("SELECT slug FROM team WHERE id = $1")
        .bind(&team_id)
        .fetch_one(&state.db)
        .await?;
    project.assign_slug(&state.db, &team_slug).await?;
    state.bus.wake_tower("projects");

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "id": project.id,
            "name": project.name,
            "slug": project.slug,
            "url": project.url(&state.settings),
        })),
    )
        .into_response())
}

pub async fn get(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    Ok(Json(project_json(&state, &project).await).into_response())
}

/// serde helper: absent → None, explicit null → Some(None), value →
/// Some(Some(v)). A bare `Option<Option<T>>` collapses null and absent.
fn deserialize_double_option<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Deserialize)]
pub struct PatchProject {
    pub name: Option<String>,
    pub description: Option<String>,
    /// Shallow-merged into project.config.
    pub config: Option<Value>,
    /// Assign to a remote Docker node (null = local daemon).
    /// Option<Option<..>> so "absent" and "explicit null" differ.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub remote_node_id: Option<Option<String>>,
    /// Full replacement of the environments array (add/remove/edit —
    /// devpush form semantics serialize the whole list anyway).
    pub environments: Option<Vec<runway_core::models::Environment>>,
}

pub async fn patch(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<PatchProject>,
) -> ApiResult<Response> {
    let mut project = accessible_project_writer(&state, user.user.id, &id).await?;
    if let Some(name) = body.name {
        project.name = name;
    }
    if let Some(desc) = body.description {
        project.description = desc;
    }
    let mut edge_dirty = false;
    if let Some(patch) = body.config {
        if let (Some(obj), Some(patch)) = (project.config.as_object_mut(), patch.as_object()) {
            edge_dirty = patch.contains_key("firewall") || patch.contains_key("site_toolbar");
            let mut patch = patch.clone();
            // `protection_password` is write-only — bcrypt'd into
            // `protection.users` (Traefik basicAuth on non-prod
            // routers); the raw value is never stored.
            if let Some(pw) = patch.remove("protection_password") {
                edge_dirty = true;
                match pw.as_str().filter(|s| !s.is_empty()) {
                    Some(raw) => {
                        let hash =
                            bcrypt::hash(raw, bcrypt::DEFAULT_COST).map_err(ApiError::internal)?;
                        // Automation bypass secret — kept across password
                        // changes, rotated via its own endpoint. Never leaves
                        // the API in project reads (see project_json).
                        let bypass = obj
                            .get("protection")
                            .and_then(|p| p.get("bypass_secret"))
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .unwrap_or_else(new_bypass_secret);
                        obj.insert(
                            "protection".into(),
                            serde_json::json!({
                                "users": [format!("runway:{hash}")],
                                "bypass_secret": bypass,
                            }),
                        );
                    }
                    None => {
                        obj.remove("protection");
                    }
                }
            }
            for (k, v) in &patch {
                obj.insert(k.clone(), v.clone());
            }
        }
    }
    if let Some(node) = body.remote_node_id {
        // null clears the assignment; a value must reference a real node.
        if let Some(nid) = &node {
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM remote_node WHERE id = $1)")
                    .bind(nid)
                    .fetch_one(&state.db)
                    .await?;
            if !exists {
                return Err(ApiError::bad_request("remote node not found"));
            }
        }
        project.remote_node_id = node;
    }
    if let Some(envs) = body.environments {
        for e in &envs {
            if e.name.trim().is_empty() || e.slug.trim().is_empty() {
                return Err(ApiError::bad_request("environments need name and slug"));
            }
        }
        project.environments = serde_json::to_value(&envs).map_err(ApiError::internal)?;
    }
    validate_analytics_config(&project.config)?;
    let updated: Project = sqlx::query_as(
        "UPDATE project SET name = $2, description = $3, config = $4,
                remote_node_id = $5, environments = $6, updated_at = now()
         WHERE id = $1 RETURNING *",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.description)
    .bind(&project.config)
    .bind(&project.remote_node_id)
    .bind(&project.environments)
    .fetch_one(&state.db)
    .await?;
    // Firewall changes apply at the edge immediately — waiting for the
    // next deploy would leave a window open.
    if edge_dirty {
        rewrite_traefik(&state, &updated).await?;
    }
    state.bus.wake_tower("projects");
    Ok(Json(project_json(&state, &updated).await).into_response())
}

/// `GET /api/v1/projects/{id}/protection/bypass-secret` — writer-only
/// reveal of the automation bypass secret (stripped from project reads).
pub async fn get_bypass_secret(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let secret = project
        .config
        .get("protection")
        .and_then(|p| p.get("bypass_secret"))
        .and_then(|v| v.as_str());
    match secret {
        Some(s) => Ok(Json(json!({ "secret": s })).into_response()),
        None => Err(ApiError::not_found("deployment protection bypass secret")),
    }
}

/// `POST /api/v1/projects/{id}/protection/bypass-secret/rotate` —
/// mint a fresh secret and rewrite the edge config. Also the migration
/// path for projects protected before bypass secrets existed.
pub async fn rotate_bypass_secret(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let mut project = accessible_project_writer(&state, user.user.id, &id).await?;
    let Some(prot) = project
        .config
        .get_mut("protection")
        .and_then(|p| p.as_object_mut())
    else {
        return Err(ApiError::not_found("deployment protection is not enabled"));
    };
    if prot
        .get("users")
        .and_then(|u| u.as_array())
        .is_none_or(|u| u.is_empty())
    {
        return Err(ApiError::not_found("deployment protection is not enabled"));
    }
    let secret = new_bypass_secret();
    prot.insert("bypass_secret".into(), json!(secret));
    let updated: Project = sqlx::query_as(
        "UPDATE project SET config = $2, updated_at = now() WHERE id = $1 RETURNING *",
    )
    .bind(&project.id)
    .bind(&project.config)
    .fetch_one(&state.db)
    .await?;
    rewrite_traefik(&state, &updated).await?;
    let mut a = runway_core::audit::Audit::new("project.protection_bypass_rotate");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    runway_core::audit::log(&state.db, a).await;
    Ok(Json(json!({ "secret": secret })).into_response())
}

#[derive(Deserialize)]
pub struct DeleteProject {
    /// Must match the project name — devpush types-the-name confirm.
    pub confirm: String,
}

/// `?confirm=true` explicit acknowledgement for destructive-change gates.
#[derive(Deserialize, Default)]
pub struct ConfirmQuery {
    pub confirm: Option<String>,
}

pub(crate) fn is_confirmed(q: &ConfirmQuery) -> bool {
    matches!(
        q.confirm.as_deref().map(str::to_ascii_lowercase).as_deref(),
        Some("true" | "1" | "yes")
    )
}

/// `DELETE /api/v1/projects/{id}` — marks deleted and enqueues the
/// `delete_project` job (containers, aliases, domains, edge config).
/// Active deployments require `?confirm=true` first.
pub async fn delete(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<ConfirmQuery>,
    body: Option<Json<DeleteProject>>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let confirmed = is_confirmed(&q);
    if !confirmed {
        let active: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT id, branch, status FROM deployment
             WHERE project_id = $1 AND conclusion IS NULL
             ORDER BY created_at DESC",
        )
        .bind(&project.id)
        .fetch_all(&state.db)
        .await?;
        if !active.is_empty() {
            let affected = active
                .iter()
                .map(|(id, branch, status)| {
                    json!({
                        "kind": "deployment",
                        "id": id,
                        "label": format!("{branch} ({status})"),
                    })
                })
                .collect();
            return Err(ApiError::requires_confirmation(
                format!(
                    "project '{}' has {} active deployment(s); retry with ?confirm=true",
                    project.name,
                    active.len()
                ),
                affected,
            ));
        }
        let Some(Json(body)) = body else {
            return Err(ApiError::bad_request("type the project name to confirm"));
        };
        if body.confirm != project.name {
            return Err(ApiError::bad_request("type the project name to confirm"));
        }
    }
    sqlx::query("UPDATE project SET status = 'deleted', updated_at = now() WHERE id = $1")
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    runway_core::deploy::enqueue(
        &state.db,
        "delete_project",
        json!({ "project_id": project.id }),
        0,
    )
    .await?;
    let mut a = runway_core::audit::Audit::new("project.delete");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    runway_core::audit::log(&state.db, a).await;
    state.bus.wake_tower("projects");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Fresh automation bypass secret — 24 random bytes as hex.
fn new_bypass_secret() -> String {
    hex::encode(rand::random::<[u8; 24]>())
}

/// Project config safe to return to any member: secrets that gate
/// edge access (`protection.bypass_secret`) are stripped — writers
/// reveal them through the dedicated endpoint instead.
fn public_config(config: &serde_json::Value) -> serde_json::Value {
    let mut c = config.clone();
    if let Some(prot) = c.get_mut("protection").and_then(|p| p.as_object_mut()) {
        prot.remove("bypass_secret");
    }
    c
}

async fn project_json(state: &AppState, p: &Project) -> Value {
    // Deployment the production alias currently resolves to — the source
    // of truth for "what is live", as opposed to the newest deployment.
    let production_deployment_id = deploy::environment_alias(&state.db, p, "prod")
        .await
        .ok()
        .flatten()
        .map(|a| a.deployment_id);
    let primary = primary_domains(state, &[p.id.as_str()])
        .await
        .unwrap_or_default();
    json!({
        "id": p.id,
        "team_id": p.team_id,
        "name": p.name,
        "slug": p.slug,
        "description": p.description,
        "url": p.url(&state.settings),
        "primary_url": project_primary_url(state, p, primary.get(&p.id)),
        "repo_provider": p.repo_provider,
        "repo_id": p.repo_id,
        "repo_full_name": p.repo_full_name,
        "repo_branch": p.repo_branch,
        "repo_status": p.repo_status,
        "github_installation_id": p.github_installation_id,
        "gitea_connection_id": p.gitea_connection_id,
        "gitlab_connection_id": p.gitlab_connection_id,
        "bitbucket_connection_id": p.bitbucket_connection_id,
        "remote_node_id": p.remote_node_id,
        "has_avatar": p.has_avatar,
        "config": public_config(&p.config),
        "environments": p.environments,
        "production_deployment_id": production_deployment_id,
        "status": p.status,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
    })
}

// ---------------------------------------------------------------------------
// Env vars
// ---------------------------------------------------------------------------

pub async fn get_env(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    // Keys returned; values masked except empty. Port keeps them hidden in
    // the API — full values visible only in the dashboard session flow.
    let vars = project.env_vars(&state.crypto).map_err(|e| {
        tracing::error!(
            error = %e,
            project = %project.id,
            "env decrypt failed — ENCRYPTION_KEY likely differs from the key these vars were written with"
        );
        e
    })?;
    let masked: Vec<Value> = vars
        .iter()
        .map(|v| {
            json!({
                "key": v.key,
                "value": mask(&v.value),
                "environment": v.environment,
            })
        })
        .collect();
    Ok(Json(json!({ "env": masked })).into_response())
}

fn mask(value: &str) -> String {
    if value.len() <= 4 {
        "****".into()
    } else {
        format!("{}…{}", &value[..2], &value[value.len() - 2..])
    }
}

#[derive(Deserialize)]
pub struct UsageQuery {
    #[serde(default = "default_usage_days")]
    pub days: i64,
}

fn default_usage_days() -> i64 {
    30
}

/// Usage metering aggregate shared by the REST route and the MCP tool.
pub(crate) async fn project_usage(
    state: &AppState,
    project_id: &str,
    days: i64,
) -> ApiResult<Value> {
    let days = days.clamp(1, 365);
    let (row, bw) = tokio::try_join!(
        async {
            sqlx::query_as::<_, (i64, i64, i64, f64, i64, i64)>(
                "SELECT count(*),
                        count(*) FILTER (WHERE conclusion = 'succeeded'),
                        count(*) FILTER (WHERE conclusion = 'failed'),
                        coalesce(sum(extract(epoch from concluded_at - created_at)), 0)::float8,
                        coalesce(sum((config->>'artifact_bytes')::bigint)
                            FILTER (WHERE config->>'artifact_bytes' ~ '^[0-9]+$'), 0)::bigint,
                        coalesce(sum((config->>'image_bytes')::bigint)
                            FILTER (WHERE config->>'image_bytes' ~ '^[0-9]+$'), 0)::bigint
                 FROM deployment
                 WHERE project_id = $1 AND created_at > now() - make_interval(days => $2)",
            )
            .bind(project_id)
            .bind(days as i32)
            .fetch_one(&state.db)
            .await
        },
        async {
            sqlx::query_as::<_, (i64,)>(
                "SELECT coalesce(sum(delta), 0)::bigint FROM (
                     SELECT (max(m.net_tx) - min(m.net_tx))
                          + (max(m.net_rx) - min(m.net_rx)) AS delta
                     FROM deployment_metric m
                     JOIN deployment d ON d.id = m.deployment_id
                     WHERE d.project_id = $1
                       AND m.ts > now() - make_interval(days => $2)
                     GROUP BY m.deployment_id
                 ) t",
            )
            .bind(project_id)
            .bind(days as i32)
            .fetch_one(&state.db)
            .await
        },
    )?;
    Ok(json!({
        "project_id": project_id,
        "days": days,
        "deployments": row.0,
        "succeeded": row.1,
        "failed": row.2,
        "build_seconds": row.3 as i64,
        "artifact_bytes": row.4,
        "image_bytes": row.5,
        "bandwidth_bytes": bw.0,
    }))
}

/// Per-project usage metering: deploy counts, build time, artifact and
/// image bytes, and container-level bandwidth (rx+tx deltas from
/// `deployment_metric`) over the last N days (default 30).
pub async fn usage(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    axum::extract::Query(q): axum::extract::Query<UsageQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    Ok(Json(project_usage(&state, &project.id, q.days).await?).into_response())
}

#[derive(Deserialize)]
pub struct EnvVarInput {
    pub key: String,
    pub value: String,
    #[serde(default)]
    pub environment: Option<String>,
}

/// Replace the full env var list (same semantics as devpush project env edit).
pub async fn put_env(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<Vec<EnvVarInput>>,
) -> ApiResult<Response> {
    let mut project = accessible_project_writer(&state, user.user.id, &id).await?;
    for v in &body {
        if v.key.is_empty() || !v.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(ApiError::bad_request(format!(
                "invalid env key '{}'",
                v.key
            )));
        }
        if let Some(env) = &v.environment {
            if project
                .environments()
                .iter()
                .all(|e| &e.slug != env && &e.id != env)
            {
                return Err(ApiError::bad_request(format!(
                    "unknown environment '{env}'"
                )));
            }
        }
    }
    let vars: Vec<runway_core::models::EnvVar> = body
        .into_iter()
        .map(|v| runway_core::models::EnvVar {
            key: v.key,
            value: v.value,
            environment: v.environment,
        })
        .collect();
    project.set_env_vars(&state.crypto, &vars)?;
    sqlx::query("UPDATE project SET env_vars = $1, updated_at = now() WHERE id = $2")
        .bind(&project.env_vars)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })).into_response())
}

#[derive(Deserialize)]
pub struct EnvPatchInput {
    pub key: String,
    /// Omit or `delete: true` to unset.
    pub value: Option<String>,
    #[serde(default)]
    pub environment: Option<String>,
    #[serde(default)]
    pub delete: bool,
}

/// Upsert/delete individual env vars — values are masked on GET, so the CLI
/// cannot round-trip the full list; PATCH is the granular counterpart.
pub async fn patch_env(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<Vec<EnvPatchInput>>,
) -> ApiResult<Response> {
    let mut project = accessible_project_writer(&state, user.user.id, &id).await?;
    let mut vars = project.env_vars(&state.crypto)?;
    for p in &body {
        if p.key.is_empty() || !p.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(ApiError::bad_request(format!(
                "invalid env key '{}'",
                p.key
            )));
        }
        if let Some(env) = &p.environment {
            if project
                .environments()
                .iter()
                .all(|e| &e.slug != env && &e.id != env)
            {
                return Err(ApiError::bad_request(format!(
                    "unknown environment '{env}'"
                )));
            }
        }
        vars.retain(|v| !(v.key == p.key && v.environment == p.environment));
        if !p.delete {
            let value = p
                .value
                .clone()
                .ok_or_else(|| ApiError::bad_request("value required unless delete=true"))?;
            vars.push(runway_core::models::EnvVar {
                key: p.key.clone(),
                value,
                environment: p.environment.clone(),
            });
        }
    }
    project.set_env_vars(&state.crypto, &vars)?;
    sqlx::query("UPDATE project SET env_vars = $1, updated_at = now() WHERE id = $2")
        .bind(&project.env_vars)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true, "count": vars.len() })).into_response())
}

// ---------------------------------------------------------------------------
// Deploy tokens
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateDeployToken {
    pub name: String,
    pub environment_id: Option<String>,
}

pub async fn create_deploy_token(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CreateDeployToken>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let (raw, hash) = DeployToken::generate();
    let token_id = token_hex(16);
    sqlx::query(
        "INSERT INTO deploy_token (id, project_id, name, token, environment_id, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&token_id)
    .bind(&project.id)
    .bind(&body.name)
    .bind(&hash)
    .bind(&body.environment_id)
    .bind(user.user.id)
    .execute(&state.db)
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": token_id, "token": raw })),
    )
        .into_response())
}

pub async fn delete_deploy_token(
    user: AuthUser,
    State(state): State<AppState>,
    Path((project_id, token_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let _project = accessible_project_writer(&state, user.user.id, &project_id).await?;
    sqlx::query("UPDATE deploy_token SET status = 'revoked' WHERE id = $1 AND project_id = $2")
        .bind(&token_id)
        .bind(&project_id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateDomain {
    pub hostname: String,
    /// route | 301 | 302 | 307 | 308
    #[serde(rename = "type", default = "default_route")]
    pub r#type: String,
    pub environment_id: Option<String>,
}

fn default_route() -> String {
    "route".into()
}

pub async fn list_domains(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let domains: Vec<Domain> =
        sqlx::query_as("SELECT * FROM domain WHERE project_id = $1 ORDER BY id")
            .bind(&project.id)
            .fetch_all(&state.db)
            .await?;
    Ok(Json(json!({ "domains": domains })).into_response())
}

pub async fn add_domain(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CreateDomain>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let hostname = body.hostname.trim().to_lowercase();
    if hostname.is_empty()
        || hostname.len() > 253
        || !hostname
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err(ApiError::bad_request("invalid hostname"));
    }
    if !["route", "301", "302", "307", "308"].contains(&body.r#type.as_str()) {
        return Err(ApiError::bad_request("invalid domain type"));
    }
    // DNS verification lands with the domain service (Phase 3); for now
    // domains start pending and are activated by verify.
    // environment_id defaults to prod — a domain without one gets no
    // matching environment alias and the router is silently skipped.
    let domain: runway_core::models::Domain = sqlx::query_as(
        "INSERT INTO domain (project_id, hostname, type, environment_id, status)
         VALUES ($1,$2,$3,$4,'pending')
         RETURNING *",
    )
    .bind(&project.id)
    .bind(&hostname)
    .bind(&body.r#type)
    .bind(
        body.environment_id
            .clone()
            .filter(|e| !e.is_empty())
            .or_else(|| Some("prod".into())),
    )
    .fetch_one(&state.db)
    .await?;
    Ok((StatusCode::CREATED, Json(domain)).into_response())
}

/// Mark a domain active (manual flow until DNS/CF verification lands).
pub async fn verify_domain(
    user: AuthUser,
    State(state): State<AppState>,
    Path((project_id, domain_id)): Path<(String, i64)>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &project_id).await?;
    let res = sqlx::query(
        "UPDATE domain SET status = 'active', last_checked_at = now()
         WHERE id = $1 AND project_id = $2",
    )
    .bind(domain_id)
    .bind(&project.id)
    .execute(&state.db)
    .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("domain"));
    }
    runway_core::traefik::update_project_config(&state.db, &project, &state.settings, &[])
        .await
        .map_err(ApiError::from)?;
    Ok(Json(json!({ "ok": true })).into_response())
}

/// One-click Cloudflare assign: create the CNAME, add the hostname to
/// the instance tunnel ingress when one exists, mark active.
pub async fn assign_cloudflare_domain(
    user: AuthUser,
    State(state): State<AppState>,
    Path((project_id, domain_id)): Path<(String, i64)>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &project_id).await?;
    let domain: Option<(String,)> =
        sqlx::query_as("SELECT hostname FROM domain WHERE id = $1 AND project_id = $2")
            .bind(domain_id)
            .bind(&project.id)
            .fetch_optional(&state.db)
            .await?;
    let Some((hostname,)) = domain else {
        return Err(ApiError::not_found("domain"));
    };

    // Team connection wins (devpush assign-dns); instance CF config is
    // the fallback. Tunnel presence decides the CNAME target either way.
    let conn: Option<runway_core::models::CloudflareConnection> =
        sqlx::query_as("SELECT * FROM cloudflare_connection WHERE team_id = $1")
            .bind(&project.team_id)
            .fetch_optional(&state.db)
            .await?;
    let (token, account_id, tunnel_id) = match &conn {
        Some(c) => (
            c.api_token_dec(&state.crypto).map_err(ApiError::from)?,
            c.account_id.clone(),
            c.tunnel_id.clone(),
        ),
        None => {
            let (Some(token), Some(account_id)) = (
                state.settings.cf_api_token.clone(),
                state.settings.cf_account_id.clone(),
            ) else {
                return Err(ApiError::bad_request(
                    "cloudflare not configured (team connection or CF_API_TOKEN/CF_ACCOUNT_ID)",
                ));
            };
            (
                token,
                account_id,
                runway_core::tunnel::read_tunnel_state(&state.settings.data_dir)
                    .await
                    .map(|t| t.tunnel_id),
            )
        }
    };

    let cf = runway_core::cloudflare::CloudflareClient::new(token);
    // Through the tunnel when it exists (CGNAT), else straight at the app.
    let target = tunnel_id
        .as_ref()
        .map(|t| format!("{t}.cfargotunnel.com"))
        .unwrap_or_else(|| state.settings.app_hostname.clone());

    let rec = cf
        .create_or_update_dns_record(&hostname, &target, true)
        .await
        .map_err(ApiError::from)?
        .ok_or_else(|| ApiError::bad_request(format!("no cloudflare zone covers {hostname}")))?;

    if let Some(t) = &tunnel_id {
        cf_tunnel_sync(&cf, &account_id, t, Some(&hostname), None).await;
    }

    sqlx::query(
        "UPDATE domain SET status = 'active', cloudflare_zone_id = $1,
         cloudflare_record_id = $2, last_checked_at = now()
         WHERE id = $3",
    )
    .bind(rec["zone_id"].as_str().unwrap_or(""))
    .bind(rec["record_id"].as_str().unwrap_or(""))
    .bind(domain_id)
    .execute(&state.db)
    .await?;
    runway_core::traefik::update_project_config(&state.db, &project, &state.settings, &[])
        .await
        .map_err(ApiError::from)?;
    Ok(Json(json!({ "ok": true, "target": target })).into_response())
}

/// Best-effort tunnel ingress update — never blocks the request.
async fn cf_tunnel_sync(
    cf: &runway_core::cloudflare::CloudflareClient,
    account_id: &str,
    tunnel_id: &str,
    add: Option<&str>,
    remove: Option<&str>,
) {
    if let Err(e) = runway_core::tunnel::sync_ingress(cf, account_id, tunnel_id, add, remove).await
    {
        tracing::warn!(error = %e, "tunnel ingress sync failed");
    }
}

pub async fn delete_domain(
    user: AuthUser,
    State(state): State<AppState>,
    Path((project_id, domain_id)): Path<(String, i64)>,
    Query(q): Query<ConfirmQuery>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &project_id).await?;
    type DomainRow = (
        String,
        Option<String>,
        Option<String>,
        String,
        Option<String>,
    );
    let domain: Option<DomainRow> = sqlx::query_as(
        "SELECT hostname, cloudflare_zone_id, cloudflare_record_id, status, environment_id
             FROM domain WHERE id = $1 AND project_id = $2",
    )
    .bind(domain_id)
    .bind(&project.id)
    .fetch_optional(&state.db)
    .await?;

    if let Some((hostname, _, _, status, environment_id)) = &domain {
        if status == "active" && !is_confirmed(&q) {
            let wanted = environment_id
                .as_deref()
                .filter(|e| !e.is_empty())
                .unwrap_or("prod");
            let alias: Option<(String,)> = sqlx::query_as(
                "SELECT a.subdomain FROM alias a
                 JOIN deployment d ON d.id = a.deployment_id
                 WHERE d.project_id = $1 AND a.type = 'environment_id' AND a.value = $2
                 LIMIT 1",
            )
            .bind(&project.id)
            .bind(wanted)
            .fetch_optional(&state.db)
            .await?;
            if let Some((subdomain,)) = alias {
                return Err(ApiError::requires_confirmation(
                    format!(
                        "domain '{hostname}' is serving a live route; retry with ?confirm=true"
                    ),
                    vec![json!({
                        "kind": "alias",
                        "id": subdomain,
                        "label": format!("{hostname} -> {subdomain}"),
                    })],
                ));
            }
        }
    }

    // Best-effort upstream cleanup before the row goes. Team connection
    // first — the record lives in whichever CF account created it.
    if let Some((hostname, Some(zone_id), Some(record_id), _, _)) = &domain {
        let conn: Option<runway_core::models::CloudflareConnection> =
            sqlx::query_as("SELECT * FROM cloudflare_connection WHERE team_id = $1")
                .bind(&project.team_id)
                .fetch_optional(&state.db)
                .await?;
        let creds = match &conn {
            Some(c) => c
                .api_token_dec(&state.crypto)
                .ok()
                .map(|t| (t, c.account_id.clone(), c.tunnel_id.clone())),
            None => match (
                state.settings.cf_api_token.clone(),
                state.settings.cf_account_id.clone(),
            ) {
                (Some(t), Some(a)) => Some((
                    t, a, None, // instance tunnel id resolved below
                )),
                _ => None,
            },
        };
        if let Some((token, account_id, tunnel_id)) = creds {
            let cf = runway_core::cloudflare::CloudflareClient::new(token);
            let _ = cf.delete_dns_record(zone_id, record_id).await;
            let tunnel_id = tunnel_id.or_else(|| {
                // Instance tunnel — read blocking-free from disk state.
                std::fs::read_to_string(runway_core::tunnel::tunnel_state_path(
                    &state.settings.data_dir,
                ))
                .ok()
                .and_then(|raw| serde_json::from_str::<runway_core::tunnel::TunnelState>(&raw).ok())
                .map(|t| t.tunnel_id)
            });
            if let Some(t) = tunnel_id {
                cf_tunnel_sync(&cf, &account_id, &t, None, Some(hostname)).await;
            }
        }
    }

    sqlx::query("DELETE FROM domain WHERE id = $1 AND project_id = $2")
        .bind(domain_id)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    runway_core::traefik::update_project_config(&state.db, &project, &state.settings, &[])
        .await
        .map_err(ApiError::from)?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Project webhooks (outbound deployment events)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateWebhook {
    pub name: String,
    pub url: String,
    pub secret: Option<String>,
    /// deployment.* event names; empty = all.
    pub events: Option<Vec<String>>,
}

fn validate_webhook_input(name: &str, url: &str, events: &[String]) -> ApiResult<()> {
    if name.trim().is_empty() || name.len() > 100 {
        return Err(ApiError::bad_request("invalid webhook name"));
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) || url.len() > 2048 {
        return Err(ApiError::bad_request("webhook url must be http(s)"));
    }
    for e in events {
        if !runway_core::webhook::WEBHOOK_EVENTS.contains(&e.as_str()) {
            return Err(ApiError::bad_request(format!("unknown event '{e}'")));
        }
    }
    Ok(())
}

fn webhook_json(w: &runway_core::models::ProjectWebhook) -> Value {
    json!({
        "id": w.id,
        "project_id": w.project_id,
        "name": w.name,
        "url": w.url,
        "has_secret": w.secret.is_some(),
        "events": w.events,
        "status": w.status,
        "created_at": w.created_at,
    })
}

pub async fn list_webhooks(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let hooks: Vec<runway_core::models::ProjectWebhook> =
        sqlx::query_as("SELECT * FROM project_webhook WHERE project_id = $1 ORDER BY created_at")
            .bind(&project.id)
            .fetch_all(&state.db)
            .await?;
    Ok(
        Json(json!({ "webhooks": hooks.iter().map(webhook_json).collect::<Vec<_>>() }))
            .into_response(),
    )
}

pub async fn create_webhook(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CreateWebhook>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let events = body.events.unwrap_or_default();
    validate_webhook_input(&body.name, &body.url, &events)?;
    let secret_enc = match &body.secret {
        Some(s) if !s.is_empty() => Some(state.crypto.encrypt(s).map_err(ApiError::internal)?),
        _ => None,
    };
    let wid = runway_core::slugify::token_hex(16);
    sqlx::query(
        "INSERT INTO project_webhook (id, project_id, name, url, secret, events)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&wid)
    .bind(&project.id)
    .bind(body.name.trim())
    .bind(&body.url)
    .bind(&secret_enc)
    .bind(json!(events))
    .execute(&state.db)
    .await?;
    let hook: runway_core::models::ProjectWebhook =
        sqlx::query_as("SELECT * FROM project_webhook WHERE id = $1")
            .bind(&wid)
            .fetch_one(&state.db)
            .await?;
    Ok((StatusCode::CREATED, Json(webhook_json(&hook))).into_response())
}

pub async fn delete_webhook(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, webhook_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let res = sqlx::query("DELETE FROM project_webhook WHERE id = $1 AND project_id = $2")
        .bind(&webhook_id)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("webhook"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Cron jobs — scheduled deployments (devpush project cron handlers)
// ---------------------------------------------------------------------------

pub(crate) type CronRow = (
    String,                                // 0 id
    String,                                // 1 name
    String,                                // 2 schedule
    String,                                // 3 branch
    Option<String>,                        // 4 environment_id
    bool,                                  // 5 enabled
    Option<chrono::DateTime<chrono::Utc>>, // 6 last_run_at
    Option<chrono::DateTime<chrono::Utc>>, // 7 next_run_at
    String,                                // 8 kind ('deploy'|'http')
    Option<String>,                        // 9 http_path
    String,                                // 10 http_method
    Option<String>,                        // 11 last_status
    Option<String>,                        // 12 last_error
);

pub(crate) fn cron_json(r: &CronRow) -> Value {
    json!({
        "id": r.0,
        "name": r.1,
        "schedule": r.2,
        "branch": r.3,
        "environment_id": r.4,
        "enabled": r.5,
        "last_run_at": r.6.map(|t| t.to_rfc3339()),
        "next_run_at": r.7.map(|t| t.to_rfc3339()),
        "kind": r.8,
        "http_path": r.9,
        "http_method": r.10,
        "last_status": r.11,
        "last_error": r.12,
    })
}

/// `GET /projects/{id}/cron` — the project's scheduled jobs.
pub async fn list_cron(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let rows: Vec<CronRow> = sqlx::query_as(
        "SELECT id, name, schedule, branch, environment_id, enabled,
                last_run_at, next_run_at, kind, http_path, http_method,
                last_status, last_error
         FROM cron_job WHERE project_id = $1 ORDER BY created_at DESC",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await?;
    let jobs: Vec<Value> = rows.iter().map(cron_json).collect();
    Ok(Json(json!({ "cron_jobs": jobs })).into_response())
}

#[derive(Deserialize)]
pub struct CreateCronJob {
    pub name: String,
    /// "every N minutes" | "every N hours" | "*/N * * * *" | minutes.
    pub schedule: String,
    pub branch: Option<String>,
    pub environment_id: Option<String>,
    /// 'deploy' (default) or 'http'.
    pub kind: Option<String>,
    /// Path on the production deployment for kind=http, e.g. "/api/cron".
    pub http_path: Option<String>,
    pub http_method: Option<String>,
    /// Signing secret for kind=http; generated when omitted.
    pub secret: Option<String>,
}

/// `POST /projects/{id}/cron` — add a scheduled deployment or HTTP call.
/// For kind=http the response carries `secret` once.
pub async fn create_cron(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CreateCronJob>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let job = insert_cron_job(&state, &project, body).await?;
    Ok((StatusCode::CREATED, Json(job)).into_response())
}

/// Shared by REST and MCP.
pub(crate) async fn insert_cron_job(
    state: &AppState,
    project: &Project,
    body: CreateCronJob,
) -> ApiResult<Value> {
    let name = body.name.trim();
    let schedule = body.schedule.trim();
    if name.is_empty() || schedule.is_empty() {
        return Err(ApiError::bad_request("name and schedule are required"));
    }
    let interval = runway_core::cron::parse_schedule(schedule);
    if interval == 0 {
        return Err(ApiError::bad_request(
            "invalid schedule — use 'every N minutes', 'every N hours', '*/N * * * *', or minutes",
        ));
    }
    let kind = body.kind.as_deref().unwrap_or("deploy");
    let method = body.http_method.as_deref().unwrap_or("POST").to_uppercase();
    let (path, secret) = match kind {
        "deploy" => (None, None),
        "http" => {
            let path = body.http_path.as_deref().unwrap_or("").trim();
            if !runway_core::cron::valid_http_path(path) {
                return Err(ApiError::bad_request(
                    "http_path must be a path on this project, starting with '/'",
                ));
            }
            if !["GET", "POST", "PUT", "PATCH", "DELETE"].contains(&method.as_str()) {
                return Err(ApiError::bad_request(
                    "http_method must be GET, POST, PUT, PATCH or DELETE",
                ));
            }
            let secret = body
                .secret
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| token_hex(24));
            (Some(path.to_string()), Some(secret))
        }
        _ => return Err(ApiError::bad_request("kind must be deploy or http")),
    };
    let secret_enc = secret
        .as_deref()
        .map(|s| state.crypto.encrypt(s))
        .transpose()?;
    let next_run = chrono::Utc::now() + chrono::Duration::minutes(interval as i64);
    let row: CronRow = sqlx::query_as(
        "INSERT INTO cron_job (id, project_id, name, schedule, branch,
                               environment_id, kind, http_path, http_method,
                               secret_enc, next_run_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id, name, schedule, branch, environment_id, enabled,
                   last_run_at, next_run_at, kind, http_path, http_method,
                   last_status, last_error",
    )
    .bind(token_hex(16))
    .bind(&project.id)
    .bind(name)
    .bind(schedule)
    .bind(body.branch.as_deref().unwrap_or("main"))
    .bind(&body.environment_id)
    .bind(kind)
    .bind(&path)
    .bind(&method)
    .bind(&secret_enc)
    .bind(next_run)
    .fetch_one(&state.db)
    .await?;
    let mut job = cron_json(&row);
    if let Some(secret) = secret {
        job["secret"] = json!(secret);
    }
    Ok(job)
}

#[derive(Deserialize)]
pub struct PatchCronJob {
    pub enabled: Option<bool>,
}

/// `PATCH /projects/{id}/cron/{job_id}` — enable/disable.
pub async fn patch_cron(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, job_id)): Path<(String, String)>,
    Json(body): Json<PatchCronJob>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let Some(enabled) = body.enabled else {
        return Err(ApiError::bad_request("nothing to update"));
    };
    // Re-enabling a job whose next_run lapsed re-arms it: next tick
    // fires it and pushes next_run forward by the interval.
    let row: Option<CronRow> = sqlx::query_as(
        "UPDATE cron_job SET enabled = $3,
            next_run_at = CASE WHEN $3 AND (next_run_at IS NULL OR next_run_at < now())
                THEN now() ELSE next_run_at END,
            updated_at = now()
         WHERE id = $1 AND project_id = $2
         RETURNING id, name, schedule, branch, environment_id, enabled,
                   last_run_at, next_run_at, kind, http_path, http_method,
                   last_status, last_error",
    )
    .bind(&job_id)
    .bind(&project.id)
    .bind(enabled)
    .fetch_optional(&state.db)
    .await?;
    row.map(|r| Json(cron_json(&r)).into_response())
        .ok_or_else(|| ApiError::not_found("cron job"))
}

/// `DELETE /projects/{id}/cron/{job_id}` — remove.
pub async fn delete_cron(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, job_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let res = sqlx::query("DELETE FROM cron_job WHERE id = $1 AND project_id = $2")
        .bind(&job_id)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("cron job"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Redirect rules — path-level redirects via Traefik middlewares
// ---------------------------------------------------------------------------

type RedirectRow = (String, String, String, i32, bool, String);

fn redirect_json(r: &RedirectRow) -> Value {
    json!({
        "id": r.0,
        "source_path": r.1,
        "target_url": r.2,
        "status_code": r.3,
        "enabled": r.4,
        "created_at": r.5,
    })
}

/// Rebuild the project's Traefik config after rule mutations.
async fn rewrite_traefik(state: &AppState, project: &Project) -> ApiResult<()> {
    runway_core::traefik::update_project_config(&state.db, project, &state.settings, &[])
        .await
        .map_err(ApiError::from)
}

/// `GET /projects/{id}/redirects`.
pub async fn list_redirects(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let rows: Vec<RedirectRow> = sqlx::query_as(
        "SELECT id, source_path, target_url, status_code, enabled,
                created_at::text
         FROM redirect_rule WHERE project_id = $1 ORDER BY created_at",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await?;
    let rules: Vec<Value> = rows.iter().map(redirect_json).collect();
    Ok(Json(json!({ "redirect_rules": rules })).into_response())
}

#[derive(Deserialize)]
pub struct CreateRedirect {
    /// Literal source path, e.g. `/old-blog`.
    pub source_path: String,
    /// Absolute target URL, e.g. `https://example.com/new`.
    pub target_url: String,
    /// 301/302/307/308 — default 301.
    pub status_code: Option<i32>,
}

/// `POST /projects/{id}/redirects`.
pub async fn create_redirect(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CreateRedirect>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let source = body.source_path.trim();
    let target = body.target_url.trim();
    if !source.starts_with('/') {
        return Err(ApiError::bad_request("source_path must start with /"));
    }
    if !(target.starts_with("http://") || target.starts_with("https://")) {
        return Err(ApiError::bad_request("target_url must be absolute"));
    }
    let status_code = body.status_code.unwrap_or(301);
    if !matches!(status_code, 301 | 302 | 307 | 308) {
        return Err(ApiError::bad_request("status_code must be 301/302/307/308"));
    }
    let rid = token_hex(16);
    let row: RedirectRow = sqlx::query_as(
        "INSERT INTO redirect_rule (id, project_id, source_path, target_url,
                                    status_code)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING id, source_path, target_url, status_code, enabled,
                   created_at::text",
    )
    .bind(&rid)
    .bind(&project.id)
    .bind(source)
    .bind(target)
    .bind(status_code)
    .fetch_one(&state.db)
    .await?;
    rewrite_traefik(&state, &project).await?;
    Ok((StatusCode::CREATED, Json(redirect_json(&row))).into_response())
}

#[derive(Deserialize)]
pub struct PatchRedirect {
    pub enabled: Option<bool>,
    pub source_path: Option<String>,
    pub target_url: Option<String>,
    pub status_code: Option<i32>,
}

/// `PATCH /projects/{id}/redirects/{rid}`.
pub async fn patch_redirect(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, rid)): Path<(String, String)>,
    Json(body): Json<PatchRedirect>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    if let Some(sc) = body.status_code {
        if !matches!(sc, 301 | 302 | 307 | 308) {
            return Err(ApiError::bad_request("status_code must be 301/302/307/308"));
        }
    }
    let row: Option<RedirectRow> = sqlx::query_as(
        "UPDATE redirect_rule SET
            enabled = COALESCE($3, enabled),
            source_path = COALESCE($4, source_path),
            target_url = COALESCE($5, target_url),
            status_code = COALESCE($6, status_code)
         WHERE id = $1 AND project_id = $2
         RETURNING id, source_path, target_url, status_code, enabled,
                   created_at::text",
    )
    .bind(&rid)
    .bind(&project.id)
    .bind(body.enabled)
    .bind(&body.source_path)
    .bind(&body.target_url)
    .bind(body.status_code)
    .fetch_optional(&state.db)
    .await?;
    let Some(row) = row else {
        return Err(ApiError::not_found("redirect rule"));
    };
    rewrite_traefik(&state, &project).await?;
    Ok(Json(redirect_json(&row)).into_response())
}

/// `DELETE /projects/{id}/redirects/{rid}`.
pub async fn delete_redirect(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, rid)): Path<(String, String)>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    let res = sqlx::query("DELETE FROM redirect_rule WHERE id = $1 AND project_id = $2")
        .bind(&rid)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("redirect rule"));
    }
    rewrite_traefik(&state, &project).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Export / import — devpush `project_export` / `project_import`
// ---------------------------------------------------------------------------

/// `GET /projects/{id}/export` — JSON dump of config + env vars +
/// redirect rules. Env values are decrypted in the export (devpush
/// parity — the file is the secrets container; treat it as such).
pub async fn export_project(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let vars = project.env_vars(&state.crypto)?;
    let rules: Vec<RedirectRow> = sqlx::query_as(
        "SELECT id, source_path, target_url, status_code, enabled,
                created_at::text
         FROM redirect_rule WHERE project_id = $1 ORDER BY created_at",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await?;
    let body = json!({
        "version": "1.0",
        "project": {
            "name": project.name,
            "repo_provider": project.repo_provider,
            "repo_full_name": project.repo_full_name,
            "repo_base_url": project.repo_base_url,
            "config": project.config,
        },
        "environment_variables": vars,
        "redirect_rules": rules.iter().map(|r| json!({
            "source_path": r.1,
            "target_url": r.2,
            "status_code": r.3,
            "enabled": r.4,
        })).collect::<Vec<_>>(),
    });
    Ok((
        [(
            axum::http::header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}-export.json\"", project.name),
        )],
        Json(body),
    )
        .into_response())
}

/// `POST /projects/{id}/import` — merge an export into the project.
/// devpush parity: config keys are merged (imported wins), env vars are
/// appended when (key, environment) isn't already present, redirect
/// rules are added unconditionally.
pub async fn import_project(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    let mut project = accessible_project_writer(&state, user.user.id, &id).await?;

    // config merge
    if let Some(imported) = body
        .get("project")
        .and_then(|p| p.get("config"))
        .and_then(|c| c.as_object())
    {
        let cfg = project
            .config
            .as_object_mut()
            .ok_or_else(|| ApiError::bad_request("project config is not an object"))?;
        for (k, v) in imported {
            cfg.insert(k.clone(), v.clone());
        }
        validate_analytics_config(&project.config)?;
    }

    // env var merge — skip duplicates on (key, environment)
    if let Some(imported) = body.get("environment_variables").and_then(|v| v.as_array()) {
        let mut vars = project.env_vars(&state.crypto)?;
        let existing: std::collections::HashSet<(String, Option<String>)> = vars
            .iter()
            .map(|v| (v.key.clone(), v.environment.clone()))
            .collect();
        for ev in imported {
            let var: runway_core::models::EnvVar = serde_json::from_value(ev.clone())
                .map_err(|_| ApiError::bad_request("malformed environment_variables entry"))?;
            if var.key.is_empty() {
                return Err(ApiError::bad_request("env var key must not be empty"));
            }
            if !existing.contains(&(var.key.clone(), var.environment.clone())) {
                vars.push(var);
            }
        }
        project.set_env_vars(&state.crypto, &vars)?;
        sqlx::query("UPDATE project SET env_vars = $1, updated_at = now() WHERE id = $2")
            .bind(&project.env_vars)
            .bind(&project.id)
            .execute(&state.db)
            .await?;
    }

    // redirect rules — added unconditionally (devpush parity: no dedupe)
    let mut added = 0i64;
    if let Some(rules) = body.get("redirect_rules").and_then(|v| v.as_array()) {
        for r in rules {
            let source = r.get("source_path").and_then(|v| v.as_str()).unwrap_or("");
            let target = r.get("target_url").and_then(|v| v.as_str()).unwrap_or("");
            if source.is_empty() || target.is_empty() {
                return Err(ApiError::bad_request(
                    "redirect rule requires source_path and target_url",
                ));
            }
            let status_code = r.get("status_code").and_then(|v| v.as_i64()).unwrap_or(301) as i32;
            let enabled = r.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            sqlx::query(
                "INSERT INTO redirect_rule (id, project_id, source_path,
                                           target_url, status_code, enabled)
                 VALUES ($1,$2,$3,$4,$5,$6)",
            )
            .bind(token_hex(16))
            .bind(&project.id)
            .bind(source)
            .bind(target)
            .bind(status_code)
            .bind(enabled)
            .execute(&state.db)
            .await?;
            added += 1;
        }
        rewrite_traefik(&state, &project).await?;
    }

    sqlx::query("UPDATE project SET config = $1, updated_at = now() WHERE id = $2")
        .bind(&project.config)
        .bind(&project.id)
        .execute(&state.db)
        .await?;
    state.bus.wake_tower("projects");

    Ok(Json(json!({ "ok": true, "redirect_rules_added": added })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(snippet: &str, meta: &str) -> Value {
        json!({
            "analytics_snippet": snippet,
            "analytics_meta": meta,
        })
    }

    #[test]
    fn analytics_snippet_allows_script_blocks() {
        assert!(validate_analytics_config(&cfg(
            "<script defer src=\"https://x.test/a.js\"></script>\n<script>window.a=1</script>",
            ""
        ))
        .is_ok());
        assert!(validate_analytics_config(&cfg(
            "<SCRIPT SRC=\"https://x.test/a.js\"></SCRIPT>",
            ""
        ))
        .is_ok());
    }

    #[test]
    fn analytics_snippet_rejects_non_script_markup() {
        for bad in [
            "<script src=\"https://x.test/a.js\"></script><img src=x onerror=alert(1)>",
            "<iframe src=\"https://evil.test\"></iframe>",
            "<form action=\"https://evil.test\"></form>",
            "<meta http-equiv=\"refresh\" content=\"0;url=https://evil.test\">",
            "<script src=\"https://x.test/a.js\">", // unclosed
            "<svg onload=alert(1)></svg>",
        ] {
            assert!(
                validate_analytics_config(&cfg(bad, "")).is_err(),
                "accepted: {bad}"
            );
        }
    }

    #[test]
    fn analytics_meta_allows_verification_tags_only() {
        assert!(validate_analytics_config(&cfg(
            "",
            "<meta name=\"google-site-verification\" content=\"tok\">"
        ))
        .is_ok());
        assert!(validate_analytics_config(&cfg(
            "",
            "<meta name=\"a\" content=\"b\">\n<meta content=\"c\" name=\"d\">"
        ))
        .is_ok());
        for bad in [
            "<meta http-equiv=\"refresh\" content=\"0;url=https://evil.test\">",
            "<meta name=\"x\" content=\"a\"><script>alert(1)</script>",
            "<meta charset=\"utf-8\">",
            "plain text",
        ] {
            assert!(
                validate_analytics_config(&cfg("", bad)).is_err(),
                "accepted: {bad}"
            );
        }
    }

    #[test]
    fn analytics_snippet_size_cap() {
        let big = format!("<script>{}</script>", "x".repeat(17 * 1024));
        assert!(validate_analytics_config(&cfg(&big, "")).is_err());
    }

    #[test]
    fn patch_remote_node_id_distinguishes_absent_null_and_value() {
        let absent: PatchProject = serde_json::from_str("{}").unwrap();
        assert!(absent.remote_node_id.is_none());
        let null: PatchProject = serde_json::from_str("{\"remote_node_id\":null}").unwrap();
        assert_eq!(null.remote_node_id, Some(None));
        let node: PatchProject = serde_json::from_str("{\"remote_node_id\":\"node01\"}").unwrap();
        assert_eq!(node.remote_node_id, Some(Some("node01".to_string())));
    }
}
