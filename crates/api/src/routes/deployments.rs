//! Deployment routes: create (manual/latest commit), list, inspect,
//! cancel, skip, redeploy, rollback, promote, promotion diff,
//! logs (history + SSE stream).

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::deploy::{self, CommitInfo};
use runway_core::models::{Deployment, Project};

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

async fn accessible_project(state: &AppState, user_id: i64, id: &str) -> ApiResult<Project> {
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

/// Enforce opt-in instance quotas before creating a deployment.
async fn enforce_quotas(state: &AppState, project: &Project) -> ApiResult<()> {
    if let Some(v) = runway_core::quota::check(&state.db, &state.settings, &project.team_id)
        .await
        .map_err(ApiError::from)?
    {
        return Err(ApiError::quota_exceeded(
            v.bucket,
            v.current,
            v.limit,
            v.reset_at.to_rfc3339(),
            v.retry_after,
            v.suggestion,
        ));
    }
    Ok(())
}

async fn accessible_deployment(
    state: &AppState,
    user_id: i64,
    id: &str,
) -> ApiResult<(Deployment, Project)> {
    let dep = deploy::get(&state.db, id)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let project = accessible_project(state, user_id, &dep.project_id).await?;
    Ok((dep, project))
}

fn deployment_json(state: &AppState, d: &Deployment, project: &Project) -> Value {
    let aliases = deploy::alias_domains(d, project, &state.settings);
    json!({
        "id": d.id,
        "project_id": d.project_id,
        "project_name": project.name,
        "status": d.status,
        "computed_status": d.computed_status(),
        "conclusion": d.conclusion,
        "trigger": d.trigger,
        "environment_id": d.environment_id,
        "branch": d.branch,
        "commit_sha": d.commit_sha,
        "commit_meta": d.commit_meta,
        "repo_provider": d.repo_provider,
        "repo_full_name": d.repo_full_name,
        "repo_base_url": d.repo_base_url,
        "url": d.url(project.slug.as_deref().unwrap_or(&project.id), &state.settings),
        "urls": {
            "immutable": d.hostname(project.slug.as_deref().unwrap_or(&project.id), &state.settings),
            "environment": aliases.get("environment_domain"),
            "branch": aliases.get("branch_domain"),
        },
        "error": d.error,
        "container_id": d.container_id,
        "container_name": d.container_name(),
        "container_status": d.container_status,
        "public_inspect": d.public_inspect,
        "observed_status": d.observed_status,
        "observed_exit_code": d.observed_exit_code,
        "observed_at": d.observed_at,
        "observed_missing_count": d.observed_missing_count,
        "created_at": d.created_at,
        "concluded_at": d.concluded_at,
    })
}

/// `GET /api/v1/deployments` — latest deployments across all projects the
/// user can see. Powers the global Deployments view + dashboard.
#[derive(Deserialize)]
pub struct IndexQuery {
    /// Max rows, newest first (default 50, max 500).
    pub limit: Option<i64>,
    /// Only deployments created within the last N hours (max 90 days).
    pub hours: Option<i64>,
}

pub async fn index(
    user: AuthUser,
    State(state): State<AppState>,
    Query(q): Query<IndexQuery>,
    headers: axum::http::HeaderMap,
) -> ApiResult<Response> {
    let limit = q.limit.unwrap_or(50).clamp(1, 500);
    // None = no time bound; the window only narrows what `limit` returns.
    let hours = q.hours.map(|h| h.clamp(1, 24 * 90) as i32);
    let cache_key = format!(
        "deployments:{}:{}:{limit}:{}",
        user.user.id,
        user.cache_identity(),
        hours.unwrap_or(0)
    );
    if let Some(resp) = crate::routes::api::cached_etag_response(&state, &cache_key, &headers) {
        return Ok(resp);
    }
    let generation = runway_core::events::revision();
    let projects =
        crate::routes::projects::user_projects_scoped(&state, user.user.id, user.project_scope())
            .await?;
    let ids: Vec<&str> = projects.iter().map(|p| p.id.as_str()).collect();
    let by_id: std::collections::HashMap<&str, &Project> =
        projects.iter().map(|p| (p.id.as_str(), p)).collect();
    let deployments: Vec<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment WHERE project_id = ANY($1) \
         AND ($3::int IS NULL OR created_at > now() - make_interval(hours => $3)) \
         ORDER BY created_at DESC LIMIT $2",
    )
    .bind(&ids)
    .bind(limit)
    .bind(hours)
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = deployments
        .iter()
        .filter_map(|d| {
            by_id.get(d.project_id.as_str()).map(|p| {
                let mut v = deployment_json(&state, d, p);
                v["project_name"] = json!(p.name);
                v
            })
        })
        .collect();
    crate::routes::api::store_etag_response(
        &state,
        cache_key,
        generation,
        &headers,
        &json!({ "deployments": items }),
    )
}

pub async fn list(
    user: AuthUser,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
    Query(q): Query<ListQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &project_id).await?;
    let limit = q.limit.unwrap_or(30).clamp(1, 100);
    let deployments: Vec<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2",
    )
    .bind(&project.id)
    .bind(limit)
    .fetch_all(&state.db)
    .await?;
    let items: Vec<Value> = deployments
        .iter()
        .map(|d| deployment_json(&state, d, &project))
        .collect();
    Ok(Json(json!({ "deployments": items })).into_response())
}

#[derive(Deserialize)]
pub struct ListQuery {
    pub limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct CreateDeployment {
    /// Branch to deploy (defaults to the production branch).
    pub branch: Option<String>,
}

/// Trigger a deployment on the latest commit of a branch.
pub async fn create(
    user: AuthUser,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
    headers: axum::http::HeaderMap,
    body: Option<Json<CreateDeployment>>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &project_id).await?;
    let branch = body
        .and_then(|b| b.0.branch)
        .filter(|b| !b.is_empty())
        .unwrap_or_else(|| {
            if project.repo_branch.is_empty() {
                "main".into()
            } else {
                project.repo_branch.clone()
            }
        });

    let has_remote = match project.repo_provider.as_str() {
        "github" | "github_enterprise" => project.github_installation_id.is_some(),
        "gitea" | "forgejo" => project.gitea_connection_id.is_some(),
        "gitlab" => project.gitlab_connection_id.is_some(),
        "bitbucket" => project.bitbucket_connection_id.is_some(),
        _ => false,
    };

    let idem = headers.get("idempotency-key").and_then(|v| v.to_str().ok());
    let (dep, replayed) = if has_remote {
        trigger_deployment(&state, &project, &branch, "user", Some(user.user.id), idem).await?
    } else {
        // No git remote — redeploy the latest uploaded archive on this branch.
        let prev: Option<Deployment> = sqlx::query_as(
            "SELECT * FROM deployment WHERE project_id = $1 AND branch = $2 \
             AND config->>'source_archive' IS NOT NULL \
             ORDER BY created_at DESC LIMIT 1",
        )
        .bind(&project.id)
        .bind(&branch)
        .fetch_optional(&state.db)
        .await?;
        let Some(prev) = prev else {
            return Err(ApiError::bad_request(
                "project has no git remote — deploy via `runway deploy` first",
            ));
        };
        (
            redeploy_dep(&state, user.user.id, &prev, &project).await?,
            false,
        )
    };
    let mut a = runway_core::audit::Audit::new("deployment.create");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    a.resource_type = Some("deployment");
    a.resource_id = Some(dep.id.clone());
    a.detail = Some(format!("branch={branch}"));
    runway_core::audit::log(&state.db, a).await;
    let mut body = deployment_json(&state, &dep, &project);
    if replayed {
        body["idempotent_replay"] = true.into();
    }
    Ok((StatusCode::CREATED, Json(body)).into_response())
}

/// Shared: resolve latest commit via the repo's provider and
/// create+enqueue a deployment.
pub async fn trigger_deployment(
    state: &AppState,
    project: &Project,
    branch: &str,
    trigger: &str,
    user_id: Option<i64>,
    idempotency_key: Option<&str>,
) -> ApiResult<(Deployment, bool)> {
    // `Idempotency-Key` — replay the existing deployment instead of
    // queueing a duplicate. jarvis: check-then-create has a small race
    // window; upgrade to a partial unique index if retries get noisy.
    let key = idempotency_key.map(str::trim).filter(|k| !k.is_empty());
    if let Some(key) = key {
        let existing: Option<Deployment> = sqlx::query_as(
            "SELECT * FROM deployment
             WHERE project_id = $1 AND config->>'idempotency_key' = $2
             ORDER BY created_at DESC LIMIT 1",
        )
        .bind(&project.id)
        .bind(key)
        .fetch_optional(&state.db)
        .await?;
        if let Some(d) = existing {
            return Ok((d, true));
        }
    }
    enforce_quotas(state, project).await?;

    let info = deploy::resolve_commit(
        &state.db,
        &state.crypto,
        state.github.if_configured(),
        project,
        branch,
    )
    .await
    .map_err(|e| ApiError::bad_request(e.to_string()))?;
    if info.sha.is_empty() {
        return Err(ApiError::bad_request("could not resolve commit"));
    }

    let extra = key.map(|k| json!({ "idempotency_key": k }));
    Ok((
        deploy::create(
            &state.db,
            &state.bus,
            &state.crypto,
            project,
            branch,
            &info,
            trigger,
            user_id,
            extra,
        )
        .await?,
        false,
    ))
}

pub async fn get(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    Ok(Json(deployment_details(&state, &dep, &project).await?).into_response())
}

#[derive(Deserialize)]
pub struct UpdateDeployment {
    pub public_inspect: Option<bool>,
}

/// `PATCH /api/v1/deployments/{id}` — toggle opt-in `public_inspect`
/// (writer RBAC). Only this flag is mutable; deployments are immutable.
pub async fn patch(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<UpdateDeployment>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    crate::routes::projects::accessible_project_writer(&state, user.user.id, &project.id).await?;
    let public = body.public_inspect.unwrap_or(dep.public_inspect);
    sqlx::query("UPDATE deployment SET public_inspect = $1 WHERE id = $2")
        .bind(public)
        .bind(&dep.id)
        .execute(&state.db)
        .await?;
    let mut a = runway_core::audit::Audit::new("deployment.update");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    a.resource_type = Some("deployment");
    a.resource_id = Some(dep.id.clone());
    a.detail = Some(format!("public_inspect={public}"));
    runway_core::audit::log(&state.db, a).await;
    let ok: Option<Deployment> = sqlx::query_as("SELECT * FROM deployment WHERE id = $1")
        .bind(&dep.id)
        .fetch_optional(&state.db)
        .await?;
    let dep = ok.ok_or_else(|| ApiError::not_found("deployment"))?;
    Ok(Json(deployment_details(&state, &dep, &project).await?).into_response())
}

/// Metadata-only manifest value: ids, preset/runtime, aliases, env KEY
/// names (never values), and usage counters.
pub(crate) async fn manifest_value(state: &AppState, dep: &Deployment, project: &Project) -> Value {
    let env_keys: Vec<String> = {
        let mut keys: Vec<String> = project
            .env_vars(&state.crypto)
            .unwrap_or_default()
            .into_iter()
            .map(|v| v.key)
            .collect();
        keys.sort();
        keys.dedup();
        keys
    };
    let artifact_bytes = dep
        .config
        .get("artifact_bytes")
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
        })
        .unwrap_or(0);
    let build_seconds: f64 = sqlx::query_scalar(
        "SELECT COALESCE(EXTRACT(EPOCH FROM concluded_at - created_at), 0)::float8
         FROM deployment WHERE id = $1",
    )
    .bind(&dep.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(0.0);
    let log_bytes = tokio::fs::metadata(state.logs.path(&dep.id))
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    let preset = dep
        .config
        .get("preset")
        .or_else(|| project.config.get("preset"))
        .cloned()
        .unwrap_or(Value::Null);
    let aliases = deploy::alias_domains(dep, project, &state.settings);
    let runtime = if dep.is_static() { "static" } else { "server" };
    json!({
        "id": dep.id,
        "project_id": dep.project_id,
        "environment_id": dep.environment_id,
        "branch": dep.branch,
        "commit_sha": dep.commit_sha,
        "preset": preset,
        "runtime": runtime,
        "status": dep.status,
        "computed_status": dep.computed_status(),
        "conclusion": dep.conclusion,
        "aliases": aliases,
        "env_keys": env_keys,
        "usage": {
            "build_seconds": build_seconds.round() as i64,
            "artifact_bytes": artifact_bytes,
            "log_bytes": log_bytes,
        },
        "created_at": dep.created_at,
        "concluded_at": dep.concluded_at,
    })
}

/// `GET /api/v1/deployments/{id}/manifest` — metadata + usage. Public
/// only when the deployment opted into `public_inspect`; otherwise read
/// RBAC applies. Never includes env values or secrets.
pub async fn manifest(
    crate::auth::OptionalAuth(auth): crate::auth::OptionalAuth,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let dep = deploy::get(&state.db, &id)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let project = if dep.public_inspect {
        deploy::get_project(&state.db, &dep.project_id)
            .await?
            .ok_or_else(|| ApiError::not_found("project"))?
    } else {
        let user = auth.ok_or_else(|| ApiError::unauthorized("authentication required"))?;
        accessible_project(&state, user.user.id, &dep.project_id).await?
    };
    Ok(Json(manifest_value(&state, &dep, &project).await).into_response())
}

pub(super) async fn deployment_details(
    state: &AppState,
    dep: &Deployment,
    project: &Project,
) -> ApiResult<Value> {
    let mut body = deployment_json(state, dep, project);
    let alias_state = |alias: runway_core::models::Alias| {
        json!({
            "subdomain": alias.subdomain,
            "current_deployment_id": alias.deployment_id,
            "previous_deployment_id": alias.previous_deployment_id,
        })
    };
    // Implicit branch previews have no named environment or rollback alias.
    body["env_state"] = if dep.environment_id == "prod"
        || project.environment_by_id(&dep.environment_id).is_some()
    {
        deploy::environment_alias(&state.db, project, &dep.environment_id)
            .await?
            .map(alias_state)
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    body["prod_state"] = if dep.environment_id == "prod" {
        body["env_state"].clone()
    } else {
        deploy::environment_alias(&state.db, project, "prod")
            .await?
            .map(alias_state)
            .unwrap_or(Value::Null)
    };
    body["preview_url"] = Value::Null;
    if dep.conclusion.as_deref() == Some("succeeded")
        && matches!(
            body["computed_status"].as_str(),
            Some("running" | "unhealthy")
        )
    {
        let protected = project
            .config
            .pointer("/protection/users")
            .and_then(Value::as_array)
            .is_some_and(|users| !users.is_empty());
        let firewall = project.config.get("firewall").is_some_and(Value::is_object);
        if dep.remote_node_id.is_none() && !protected && !firewall {
            body["preview_url"] = body["url"].clone();
        } else {
            // File-provider aliases apply project protection and can reach remote runtimes.
            let domains = deploy::alias_domains(dep, project, &state.settings);
            if body["prod_state"]["current_deployment_id"].as_str() == Some(dep.id.as_str()) {
                body["preview_url"] = json!(project.url(&state.settings));
            } else if body["env_state"]["current_deployment_id"].as_str() == Some(dep.id.as_str()) {
                body["preview_url"] = json!(domains.get("environment_url"));
            } else if let Some(subdomain) = domains.get("environment_id_subdomain") {
                let serves_deployment: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM alias WHERE subdomain = $1 AND deployment_id = $2)",
                )
                .bind(subdomain)
                .bind(&dep.id)
                .fetch_one(&state.db)
                .await?;
                if serves_deployment {
                    body["preview_url"] = json!(domains.get("environment_id_url"));
                }
            }
        }
    }
    Ok(body)
}

#[derive(Deserialize)]
pub struct PreviewQuery {
    pub prefer: Option<String>,
}

fn with_preview_token(url: &str, token: &str) -> String {
    let sep = if url.contains('?') { '&' } else { '?' };
    format!("{url}{sep}_runway_preview={token}")
}

fn csp_allows_origin(csp: &str, target_origin: &str) -> Option<bool> {
    let parsed_target = reqwest::Url::parse(target_origin).ok()?;
    let target_scheme = parsed_target.scheme();
    let target_host = parsed_target.host_str()?;
    for directive in csp.split(';') {
        let mut parts = directive.split_whitespace();
        let Some(name) = parts.next() else {
            continue;
        };
        if !name.eq_ignore_ascii_case("frame-ancestors") {
            continue;
        }
        for tok in parts {
            let t = tok.to_ascii_lowercase();
            if t == "'none'" {
                return Some(false);
            }
            if t == "*" {
                return Some(true);
            }
            if t == "https:" && target_scheme == "https" {
                return Some(true);
            }
            if t == "http:" && target_scheme == "http" {
                return Some(true);
            }
            if t == target_origin.to_ascii_lowercase() {
                return Some(true);
            }
            if let Some(rest) = t.strip_prefix("https://*.") {
                if target_scheme == "https"
                    && (target_host.ends_with(&format!(".{rest}")) || target_host == rest)
                {
                    return Some(true);
                }
            }
            if let Some(rest) = t.strip_prefix("http://*.") {
                if target_scheme == "http"
                    && (target_host.ends_with(&format!(".{rest}")) || target_host == rest)
                {
                    return Some(true);
                }
            }
            if let Some(rest) = t.strip_prefix("*.") {
                if target_host.ends_with(&format!(".{rest}")) {
                    return Some(true);
                }
            }
        }
        return Some(false);
    }
    None
}

/// Inspect response headers to tell whether `dashboard_origin` can embed
/// the page in an iframe. CSP `frame-ancestors` supersedes `X-Frame-Options`.
fn frame_block_reason(
    headers: &reqwest::header::HeaderMap,
    page_origin: &str,
    dashboard_origin: &str,
) -> Option<String> {
    let mut csp_verdict: Option<bool> = None;
    for val in headers.get_all(reqwest::header::CONTENT_SECURITY_POLICY) {
        if let Ok(s) = val.to_str() {
            if let Some(allowed) = csp_allows_origin(s, dashboard_origin) {
                csp_verdict = Some(csp_verdict.unwrap_or(true) && allowed);
            }
        }
    }
    if let Some(allowed) = csp_verdict {
        return if allowed {
            None
        } else {
            Some("Blocked by Content-Security-Policy frame-ancestors".into())
        };
    }
    for val in headers.get_all(reqwest::header::X_FRAME_OPTIONS) {
        if let Ok(s) = val.to_str() {
            let v = s.trim().to_ascii_lowercase();
            if v == "deny" || (v == "sameorigin" && page_origin != dashboard_origin) {
                return Some(format!("Blocked by X-Frame-Options: {}", s.trim()));
            }
        }
    }
    None
}

/// `GET /api/v1/deployments/{id}/preview` — probe candidate URLs for the
/// dashboard `LivePreview` iframe, falling back to the Runway alias or
/// `?_runway_preview=<token>` edge route when a custom domain or origin
/// emits frame-blocking headers.
pub async fn preview(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<PreviewQuery>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let key = format!("{}:{}", dep.id, q.prefer.as_deref().unwrap_or(""));
    if let Some(hit) = state.preview_cache.get(&key) {
        return Ok(Json(hit).into_response());
    }
    let body = preview_body(&state, &dep, &project, q.prefer.as_deref()).await?;
    state.preview_cache.insert(key, body.clone());
    Ok(Json(body).into_response())
}

async fn preview_body(
    state: &AppState,
    dep: &Deployment,
    project: &Project,
    prefer: Option<&str>,
) -> ApiResult<Value> {
    let details = deployment_details(state, dep, project).await?;
    let primary_domains =
        crate::routes::projects::primary_domains(state, &[project.id.as_str()]).await?;
    let primary_url = crate::routes::projects::project_primary_url(
        state,
        project,
        primary_domains.get(&project.id),
    );
    let project_url = project.url(&state.settings);
    let dep_preview_url = details["preview_url"].as_str().map(str::to_string);
    let prod_current = details["prod_state"]["current_deployment_id"].as_str();
    let env_current = details["env_state"]["current_deployment_id"].as_str();
    let token = runway_core::traefik::preview_token(&state.settings.secret_key, &project.id);
    let dash_origin = runway_core::traefik::dashboard_origin(&state.settings);

    let prefer_primary = prefer == Some("primary") && prod_current == Some(dep.id.as_str());
    let display_url = if prefer_primary {
        primary_url.clone()
    } else if let Some(u) = &dep_preview_url {
        u.clone()
    } else {
        dep.url(
            project.slug.as_deref().unwrap_or(&project.id),
            &state.settings,
        )
    };

    let preset = dep
        .config
        .get("preset")
        .or_else(|| project.config.get("preset"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let mut candidates: Vec<(String, bool)> = Vec::new();
    let mut push = |url: String, is_fallback: bool| {
        if !candidates.iter().any(|(u, _)| u == &url) {
            candidates.push((url, is_fallback));
        }
    };
    if prefer_primary {
        push(primary_url.clone(), false);
        push(project_url.clone(), true);
        push(with_preview_token(&project_url, &token), true);
        push(with_preview_token(&primary_url, &token), true);
    } else {
        if let Some(u) = &dep_preview_url {
            push(u.clone(), false);
            push(with_preview_token(u, &token), true);
        }
        if prod_current == Some(dep.id.as_str()) {
            push(project_url.clone(), true);
            push(with_preview_token(&project_url, &token), true);
        } else if env_current == Some(dep.id.as_str()) {
            let domains = deploy::alias_domains(dep, project, &state.settings);
            if let Some(eu) = domains.get("environment_url") {
                push(eu.clone(), true);
                push(with_preview_token(eu, &token), true);
            }
        }
    }
    if candidates.is_empty() {
        return Ok(json!({
            "embeddable": false,
            "probed": false,
            "display_url": display_url,
            "preset": preset,
            "reason": "Deployment is not serving right now",
        }));
    }

    let client = &state.http_probe;
    let mut saw_http_response = false;
    let mut last_status: Option<u16> = None;
    let mut last_ct: Option<String> = None;
    let mut last_reason: Option<String> = None;
    let mut last_og: Option<runway_core::opengraph::OgReport> = None;

    for (cand, is_fallback) in &candidates {
        let resp = match client.get(cand).send().await {
            Ok(r) => r,
            Err(e) => {
                last_reason = Some(format!("Could not reach site: {e}"));
                continue;
            }
        };
        saw_http_response = true;
        let code = resp.status().as_u16();
        last_status = Some(code);
        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        last_ct = (!ct.is_empty()).then(|| ct.clone());
        let final_origin = resp.url().origin().ascii_serialization();
        let blocked = frame_block_reason(resp.headers(), &final_origin, &dash_origin);

        if resp.status().is_success() {
            let ct_low = ct.to_ascii_lowercase();
            let is_html = ct_low.contains("text/html") || ct_low.contains("application/xhtml+xml");
            if !is_html {
                last_reason = Some(if ct.is_empty() {
                    "Site returned a non-HTML response".into()
                } else {
                    format!("Non-HTML response ({ct})")
                });
                break;
            }
            if let Some(reason) = blocked {
                if let Ok(bytes) = resp.bytes().await {
                    let html = String::from_utf8_lossy(&bytes[..bytes.len().min(64 * 1024)]);
                    last_og = Some(runway_core::opengraph::parse(&html));
                }
                last_reason = Some(reason);
                continue;
            }
            return Ok(json!({
                "embeddable": true,
                "probed": true,
                "iframe_url": cand,
                "display_url": display_url,
                "preset": preset,
                "status": code,
                "via_fallback": is_fallback,
            }));
        }

        last_reason = Some(format!("Site returned HTTP {code}"));
        if code != 401 {
            break;
        }
    }

    if !saw_http_response {
        return Ok(json!({
            "embeddable": true,
            "probed": false,
            "iframe_url": display_url,
            "display_url": display_url,
            "preset": preset,
            "via_fallback": false,
        }));
    }

    Ok(json!({
        "embeddable": false,
        "probed": true,
        "display_url": display_url,
        "preset": preset,
        "status": last_status,
        "content_type": last_ct,
        "reason": last_reason,
        "og": last_og,
    }))
}

/// Docker daemon for a deployment: its remote node when pinned, otherwise
/// the local daemon (fresh connection when the app has none cached).
pub(crate) async fn docker_for_deployment(
    state: &AppState,
    dep: &Deployment,
) -> ApiResult<bollard::Docker> {
    if let Some(nid) = dep.remote_node_id.as_deref() {
        return runway_core::docker::node_client(&state.db, nid, &state.crypto)
            .await
            .ok_or_else(|| ApiError::bad_request("deployment remote node is unreachable"));
    }
    match &state.docker {
        Some(docker) => Ok(docker.clone()),
        None => runway_core::docker::connect(&state.settings).map_err(ApiError::from),
    }
}

pub async fn cancel(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let docker = docker_for_deployment(&state, &dep).await?;
    deploy::cancel(&state.db, &state.bus, &state.settings, &docker, &dep).await?;
    let dep = deploy::get(&state.db, &id)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    runway_core::webhook::send_deployment_webhooks(
        &state.db,
        &state.crypto,
        &state.settings,
        &project,
        &dep,
        "canceled",
    )
    .await;
    Ok(
        Json(json!({ "id": dep.id, "status": dep.status, "conclusion": dep.conclusion }))
            .into_response(),
    )
}

pub async fn skip(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    deploy::skip(&state.db, &state.bus, &dep).await?;
    if let Some(dep) = deploy::get(&state.db, &id).await? {
        runway_core::webhook::send_deployment_webhooks(
            &state.db,
            &state.crypto,
            &state.settings,
            &project,
            &dep,
            "skipped",
        )
        .await;
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// Shared redeploy: same branch + commit + source archive as `dep`.
pub(crate) async fn redeploy_dep(
    state: &AppState,
    user_id: i64,
    dep: &Deployment,
    project: &Project,
) -> ApiResult<Deployment> {
    enforce_quotas(state, project).await?;
    let info = CommitInfo {
        sha: dep.commit_sha.clone(),
        message: dep
            .commit_meta
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        author: dep
            .commit_meta
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        timestamp: dep
            .commit_meta
            .get("timestamp")
            .and_then(|v| v.as_str())
            .map(String::from),
    };
    let extra = match dep.config.get("source_archive").and_then(|v| v.as_str()) {
        Some(archive) => {
            let safe = archive
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
            let path = std::path::Path::new(&state.settings.data_dir)
                .join("uploads")
                .join(archive);
            if !safe || !path.exists() {
                return Err(ApiError::bad_request(
                    "uploaded source no longer retained — deploy again via `runway deploy`",
                ));
            }
            Some(upload_config(project, archive, &path).await?)
        }
        None => None,
    };
    Ok(deploy::create(
        &state.db,
        &state.bus,
        &state.crypto,
        project,
        &dep.branch,
        &info,
        "user",
        Some(user_id),
        extra,
    )
    .await?)
}

/// Redeploy: same branch + same commit, fresh deployment.
pub async fn redeploy(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let new_dep = redeploy_dep(&state, user.user.id, &dep, &project).await?;
    Ok((
        StatusCode::CREATED,
        Json(deployment_json(&state, &new_dep, &project)),
    )
        .into_response())
}

/// Rollback an environment to its previous deployment.
pub async fn rollback(
    user: AuthUser,
    State(state): State<AppState>,
    Path((project_id, environment_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &project_id).await?;
    let alias = deploy::rollback(
        &state.db,
        &state.bus,
        &state.settings,
        &project,
        &environment_id,
    )
    .await?;
    Ok(Json(json!({
        "subdomain": alias.subdomain,
        "deployment_id": alias.deployment_id,
        "previous_deployment_id": alias.previous_deployment_id,
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct PromoteBody {
    /// Target environment — defaults to production (Vercel's "Promote").
    pub environment_id: Option<String>,
}

/// Promote a deployment so an environment's alias serves it.
pub async fn promote(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    body: Option<Json<PromoteBody>>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let environment_id = body
        .and_then(|b| b.0.environment_id)
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| "prod".into());
    let alias = deploy::promote(
        &state.db,
        &state.bus,
        &state.settings,
        &project,
        &environment_id,
        &dep,
    )
    .await?;
    Ok(Json(json!({
        "subdomain": alias.subdomain,
        "environment_id": environment_id,
        "deployment_id": alias.deployment_id,
        "previous_deployment_id": alias.previous_deployment_id,
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct DiffQuery {
    pub environment_id: Option<String>,
}

/// `GET /api/v1/deployments/{id}/diff?environment_id=prod` — key-level
/// preview of a promotion. Env values stay on the server.
pub async fn promotion_diff(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<DiffQuery>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let environment_id = q
        .environment_id
        .filter(|env| !env.is_empty())
        .unwrap_or_else(|| "prod".into());
    let diff = runway_core::promote_diff::preview(
        &state.db,
        &state.crypto,
        &state.settings,
        &project,
        &dep,
        &environment_id,
    )
    .await?;
    Ok(Json(diff).into_response())
}

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct LogsQuery {
    pub tail: Option<usize>,
}

/// Historical log tail (plain text lines).
pub async fn logs(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<LogsQuery>,
) -> ApiResult<Response> {
    let (_dep, _p) = accessible_deployment(&state, user.user.id, &id).await?;
    let lines = state
        .logs
        .tail(&id, q.tail.unwrap_or(200).min(5000))
        .await
        .map_err(ApiError::from)?;
    let response = axum::response::Response::builder()
        .header("content-type", "text/plain; charset=utf-8")
        .body(axum::body::Body::from(lines.join("\n")))
        .map_err(ApiError::internal)?;
    Ok(response.into_response())
}

/// `GET /api/v1/deployments/{id}/og?path=/` — fetch the deployed page
/// server-side and report its Open Graph / Twitter meta. Always 200: a
/// failed fetch returns `{ok:false}` so the UI can show a calm state.
#[derive(Deserialize)]
pub struct OgQuery {
    pub path: Option<String>,
}

pub async fn open_graph(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<OgQuery>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let slug = project.slug.as_deref().unwrap_or(&project.id);
    // Path must be a bare path — strip any scheme/authority attempts.
    let path = q.path.as_deref().unwrap_or("/").trim();
    let path = if path.starts_with('/') { path } else { "/" };
    let url = format!("{}{}", dep.url(slug, &state.settings), path);
    let result = state.http_probe.get(&url).send().await;
    match result {
        Ok(resp) if resp.status().is_success() => {
            let bytes = resp.bytes().await.map_err(ApiError::internal)?;
            let html = String::from_utf8_lossy(&bytes[..bytes.len().min(256 * 1024)]);
            let report = runway_core::opengraph::parse(&html);
            Ok(Json(json!({ "ok": true, "url": url, "report": report })).into_response())
        }
        Ok(resp) => Ok(Json(
            json!({ "ok": false, "url": url, "reason": format!("HTTP {}", resp.status()) }),
        )
        .into_response()),
        Err(e) => {
            Ok(Json(json!({ "ok": false, "url": url, "reason": e.to_string() })).into_response())
        }
    }
}

/// Safe retained-archive filename: no path separators, only ASCII
/// alphanumerics plus `.`/`-`, never a traversal segment.
fn safe_source_archive(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// `GET /api/v1/deployments/{id}/source` — stream the retained upload
/// tarball. Read RBAC (or a key scoped to the project); audit-logged.
pub async fn source(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    let archive = dep
        .config
        .get("source_archive")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::not_found("source archive"))?;
    if !safe_source_archive(archive) {
        return Err(ApiError::not_found("source archive"));
    }
    let path = std::path::Path::new(&state.settings.data_dir)
        .join("uploads")
        .join(archive);
    let meta = tokio::fs::metadata(&path).await;
    let (meta, file) = match meta {
        Ok(meta) => {
            let file = tokio::fs::File::open(&path)
                .await
                .map_err(ApiError::internal)?;
            (meta, file)
        }
        Err(_) => return Err(ApiError::not_found("source archive")),
    };
    let mut a = runway_core::audit::Audit::new("deployment.source_pull");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    a.resource_type = Some("deployment");
    a.resource_id = Some(dep.id.clone());
    runway_core::audit::log(&state.db, a).await;

    let stream = tokio_util::io::ReaderStream::new(file);
    let body = axum::body::Body::from_stream(stream);
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/gzip")
        .header(
            "content-disposition",
            format!("attachment; filename=\"{}.tar.gz\"", dep.id),
        )
        .header("x-content-type-options", "nosniff")
        .header("content-length", meta.len())
        .body(body)
        .map_err(ApiError::internal)
}

/// `GET /api/v1/deployments/{id}/files` — inventory of the deployed
/// static output (`data/static/<id>/`), Vercel's Resources tab.
/// Always 200: `reason` distinguishes a static deploy whose published
/// artifact is gone (`static_output_missing`) from a server/image deploy
/// that never had a file payload (`no_file_payload`).
pub async fn files(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, _p) = accessible_deployment(&state, user.user.id, &id).await?;
    let dir = std::path::Path::new(&state.settings.data_dir)
        .join("static")
        .join(&dep.id);
    let files = tokio::task::spawn_blocking(move || walk_files(&dir))
        .await
        .map_err(ApiError::internal)?;
    match files {
        Some(list) => Ok(Json(json!({
            "ok": true,
            "files": list
                .iter()
                .map(|(p, s)| json!({ "path": p, "size": s }))
                .collect::<Vec<_>>(),
        }))
        .into_response()),
        None => {
            let reason = if dep.is_static() {
                "static_output_missing"
            } else {
                "no_file_payload"
            };
            Ok(Json(json!({ "ok": false, "reason": reason })).into_response())
        }
    }
}

/// Recursive file listing under `dir` as (relative path, size) pairs —
/// None when the directory doesn't exist.
fn walk_files(dir: &std::path::Path) -> Option<Vec<(String, u64)>> {
    if !dir.is_dir() {
        return None;
    }
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let entries = std::fs::read_dir(&d).ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let Ok(meta) = entry.metadata() {
                let rel = path.strip_prefix(dir).unwrap_or(&path);
                out.push((rel.to_string_lossy().replace('\\', "/"), meta.len()));
            }
        }
    }
    out.sort();
    Some(out)
}

/// `GET /api/v1/projects/{id}/logs` — merged tail across the project's
/// recent deployments (devpush `project_logs`, file-backed instead of
/// Loki). Output lines: `<rfc3339>\t<dep7>\t<text>`, sorted by time.
pub async fn project_logs(
    user: AuthUser,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
    Query(q): Query<LogsQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &project_id).await?;
    let tail = q.tail.unwrap_or(200).clamp(1, 5000);
    let dep_ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM deployment WHERE project_id = $1 \
         ORDER BY created_at DESC LIMIT 8",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await?;
    // (timestamp prefix, short id, text) — RFC3339 sorts lexically.
    let mut merged: Vec<(String, String, String)> = Vec::new();
    for id in dep_ids {
        let short = id[..7.min(id.len())].to_string();
        for line in state.logs.tail(&id, tail).await.unwrap_or_default() {
            let mut parts = line.splitn(3, '\t');
            let ts = parts.next().unwrap_or_default().to_string();
            let _stream = parts.next();
            let text = parts.next().unwrap_or_default().to_string();
            merged.push((ts, short.clone(), text));
        }
    }
    merged.sort();
    let body = merged
        .iter()
        .rev()
        .take(tail)
        .rev()
        .map(|(ts, dep, text)| format!("{ts}\t{dep}\t{text}"))
        .collect::<Vec<_>>()
        .join("\n");
    let response = axum::response::Response::builder()
        .header("content-type", "text/plain; charset=utf-8")
        .body(axum::body::Body::from(body))
        .map_err(ApiError::internal)?;
    Ok(response.into_response())
}

/// SSE stream: replays the log file, then follows live lines.
pub async fn logs_stream(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (_dep, _p) = accessible_deployment(&state, user.user.id, &id).await?;
    let history = state.logs.tail(&id, 1000).await.unwrap_or_default();
    let rx = state.bus.subscribe(&runway_core::logs::scope(&id));

    let history_stream = futures::stream::iter(
        history
            .into_iter()
            .map(|line| Ok::<_, std::convert::Infallible>(Event::default().data(line))),
    );
    let live = tokio_stream::wrappers::BroadcastStream::new(rx).filter_map(|item| async move {
        item.ok()
            .map(|line| Ok::<_, std::convert::Infallible>(Event::default().data(line)))
    });
    let stream = history_stream.chain(live);
    Ok(Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response())
}

/// One-shot container resource stats: cpu %, memory bytes, network io,
/// pids. 404-shape `{running:false}` when the container isn't live.
pub async fn stats(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, _p) = accessible_deployment(&state, user.user.id, &id).await?;
    let Some(cid) = dep.container_id.clone() else {
        return Ok(Json(json!({ "running": false })).into_response());
    };
    let docker = if let Some(nid) = dep.remote_node_id.as_deref() {
        match runway_core::docker::node_client(&state.db, nid, &state.crypto).await {
            Some(c) => c,
            None => return Ok(Json(json!({ "running": false })).into_response()),
        }
    } else {
        match state.docker.clone() {
            Some(d) => d,
            None => return Ok(Json(json!({ "running": false })).into_response()),
        }
    };
    let Some(s) = runway_core::docker::stats_snapshot(&docker, &cid).await else {
        return Ok(Json(json!({ "running": false })).into_response());
    };
    Ok(Json(json!({
        "running": true,
        "container_name": dep.container_name(),
        "cpu_pct": (s.cpu_pct * 100.0).round() / 100.0,
        "mem_used": s.mem_used,
        "mem_limit": s.mem_limit,
        "net_rx": s.net_rx,
        "net_tx": s.net_tx,
        "pids": s.pids,
    }))
    .into_response())
}

/// `POST /api/v1/deployments/{id}/reconcile` — probe the container now
/// instead of waiting for the next monitor tick; returns the fresh
/// deployment row. Port of project_deployment_reconcile.
pub async fn reconcile(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, project) = accessible_deployment(&state, user.user.id, &id).await?;
    if let Some(cid) = dep.container_id.clone() {
        let docker = if let Some(nid) = dep.remote_node_id.as_deref() {
            runway_core::docker::node_client(&state.db, nid, &state.crypto).await
        } else {
            state.docker.clone()
        };
        if let Some(docker) = docker {
            if let Some((observed, exit_code)) =
                runway_core::docker::inspect_observed(&docker, &cid).await
            {
                let missing = if observed == "not_found" {
                    dep.observed_missing_count + 1
                } else {
                    0
                };
                sqlx::query(
                    "UPDATE deployment SET observed_status = $1, observed_exit_code = $2,
                     observed_at = now(), observed_last_seen_at = now(),
                     observed_missing_count = $3 WHERE id = $4",
                )
                .bind(&observed)
                .bind(exit_code)
                .bind(missing)
                .bind(&dep.id)
                .execute(&state.db)
                .await?;
            }
        }
    }
    let dep = deploy::get(&state.db, &id)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    Ok(Json(deployment_json(&state, &dep, &project)).into_response())
}

/// `GET /api/v1/deployments/{id}/metrics` — last 24h of monitor samples
/// (30s cadence while the container runs) for sparklines.
pub async fn metrics(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let (dep, _p) = accessible_deployment(&state, user.user.id, &id).await?;
    let rows: Vec<(chrono::DateTime<chrono::Utc>, f64, i64, i64, i64, i64)> = sqlx::query_as(
        "SELECT ts, cpu_pct, mem_used, net_rx, net_tx, pids FROM deployment_metric
         WHERE deployment_id = $1 AND ts > now() - interval '24 hours'
         ORDER BY ts ASC",
    )
    .bind(&dep.id)
    .fetch_all(&state.db)
    .await?;
    let samples: Vec<Value> = rows
        .iter()
        .map(|(ts, cpu, mem, rx, tx, pids)| {
            json!({
                "ts": ts, "cpu_pct": cpu, "mem_used": mem,
                "net_rx": rx, "net_tx": tx, "pids": pids,
            })
        })
        .collect();
    Ok(Json(json!({
        "container_name": dep.container_name(),
        "samples": samples,
    }))
    .into_response())
}

/// SSE stream of project-level deployment events.
pub async fn events(
    user: AuthUser,
    State(state): State<AppState>,
    Path(project_id): Path<String>,
) -> ApiResult<Response> {
    let _project = accessible_project(&state, user.user.id, &project_id).await?;
    let rx = state
        .bus
        .subscribe(&format!("project:{project_id}:updates"));
    let stream = tokio_stream::wrappers::BroadcastStream::new(rx).filter_map(|item| async move {
        item.ok()
            .map(|data| Ok::<_, std::convert::Infallible>(Event::default().data(data)))
    });
    Ok(Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response())
}

/// `GET /api/v1/events/tower` — authenticated coarse wake channel for
/// the dashboard Tower. Emits plain slice names ("deployments",
/// "projects", "notifications"); clients re-fetch their own authorized
/// data, so the channel carries no tenant-identifying payload.
pub async fn tower_events(_user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    let rx = state.bus.subscribe("tower");
    let stream = tokio_stream::wrappers::BroadcastStream::new(rx).filter_map(|item| async move {
        item.ok()
            .map(|data| Ok::<_, std::convert::Infallible>(Event::default().data(data)))
    });
    Ok(Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response())
}

/// `POST /api/v1/projects/{id}/deployments/upload` — deploy a local tarball
/// (gzip) without git. Streams the body to `data/uploads/<id>.tar.gz`; the
/// pipeline extracts it instead of cloning. Port of devpush's upload-deploy
/// flow, minus multipart (raw `application/gzip` body keeps CLI trivial).
pub async fn upload(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<std::collections::HashMap<String, String>>,
    headers: HeaderMap,
    body: axum::body::Body,
) -> ApiResult<Response> {
    const MAX_UPLOAD: u64 = 512 * 1024 * 1024; // jarvis: 512MB ceiling; revisit if monorepos hurt

    let project = accessible_project(&state, user.user.id, &id).await?;
    let dry_run = q
        .get("dry_run")
        .is_some_and(|v| matches!(v.as_str(), "1" | "true"));

    // Fail fast before streaming up to 512MB when an in-flight deployment
    // already holds this project's target environment. If the client sent
    // X-Runway-Upload-Sha matching the in-flight deployment (retry after an
    // edge 504), return that deployment idempotently so the CLI can attach.
    if !dry_run {
        if let Some(existing) = deploy::in_flight(&state.db, &project, &project.repo_branch).await?
        {
            let req_sha = headers
                .get("x-runway-upload-sha")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let existing_sha = existing.commit_meta.get("sha").and_then(|v| v.as_str());
            if req_sha.is_some() && req_sha == existing_sha {
                let mut payload = deployment_json(&state, &existing, &project);
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert("resumed".into(), json!(true));
                }
                return Ok((StatusCode::OK, Json(payload)).into_response());
            }
            let env_slug = project
                .environment_for_deploy(&project.repo_branch)
                .map(|e| e.env_scope_slug().to_string())
                .unwrap_or_else(|| "production".into());
            return Ok((
                StatusCode::CONFLICT,
                Json(json!({
                    "error": format!(
                        "deployment {} is already in progress for environment '{env_slug}'; \
                         attach with `runway logs {} --follow` or cancel it (`runway cancel {}`) and retry",
                        existing.id, existing.id, existing.id
                    ),
                    "code": "deployment_in_progress",
                    "deployment_id": existing.id,
                })),
            )
                .into_response());
        }
    }

    if !dry_run {
        enforce_quotas(&state, &project).await?;
    }

    let dep_id = runway_core::slugify::token_hex(16);
    let dir = std::path::Path::new(&state.settings.data_dir).join("uploads");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(ApiError::internal)?;
    let path = dir.join(format!("{dep_id}.tar.gz"));

    let mut file = tokio::fs::File::create(&path)
        .await
        .map_err(ApiError::internal)?;
    use sha2::Digest;
    let mut hasher = sha2::Sha256::new();
    let mut size: u64 = 0;
    let mut stream = body.into_data_stream();
    let result: ApiResult<()> = async {
        use tokio::io::AsyncWriteExt;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(ApiError::internal)?;
            size += chunk.len() as u64;
            if size > MAX_UPLOAD {
                return Err(ApiError::bad_request("upload exceeds 512MB limit"));
            }
            hasher.update(&chunk);
            file.write_all(&chunk).await.map_err(ApiError::internal)?;
        }
        file.flush().await.map_err(ApiError::internal)?;
        if size == 0 {
            return Err(ApiError::bad_request("empty upload body"));
        }
        Ok(())
    }
    .await;
    if let Err(e) = result {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(e);
    }

    // vercel.json → runway.json import mutates the archive in place, so it
    // runs before detection and both detection + dry-run see the result.
    let vercel_import = import_vercel_json(&path).await?;

    let extra = upload_config(&project, &format!("{dep_id}.tar.gz"), &path).await?;

    // `?dry_run=1` — report the resolved plan without creating a
    // deployment. Agents use this to preflight what an upload would do.
    if dry_run {
        let _ = tokio::fs::remove_file(&path).await;
        let mut plan = project.config.clone();
        if let (Some(dst), Some(src)) = (plan.as_object_mut(), extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }
        return Ok(Json(json!({
            "dry_run": true,
            "size_bytes": size,
            "resolved_config": plan,
            "vercel_import": vercel_import,
        }))
        .into_response());
    }

    let sha = hex::encode(hasher.finalize())[..40].to_string();
    let branch = project.repo_branch.clone();
    let commit = CommitInfo {
        sha,
        message: "Uploaded via CLI".into(),
        author: user.user.username.clone(),
        timestamp: None,
    };
    let dep = match deploy::create(
        &state.db,
        &state.bus,
        &state.crypto,
        &project,
        &branch,
        &commit,
        "api",
        Some(user.user.id),
        Some(extra),
    )
    .await
    {
        Ok(dep) => dep,
        Err(e) => {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(e.into());
        }
    };
    Ok((
        StatusCode::CREATED,
        Json(deployment_json(&state, &dep, &project)),
    )
        .into_response())
}

/// Config stamped onto a deployment that builds from an uploaded archive.
/// Git providers detect the framework at project creation; upload projects
/// have no source then, so every upload and redeploy detects it from the
/// archive. Explicit runner fields in project config always win.
async fn upload_config(
    project: &Project,
    archive: &str,
    path: &std::path::Path,
) -> ApiResult<Value> {
    let mut config = json!({});
    let has_runner = ["runner", "image", "override_image", "dockerfile_path"]
        .iter()
        .any(|k| project.config.get(k).is_some());
    if !has_runner {
        if let Some(detected) = detect_upload_preset(path).await? {
            config = detected;
        }
    }
    config["source_archive"] = archive.into();
    Ok(config)
}

/// Inspect an uploaded tarball for a runnable framework. Returns the
/// preset fields (or `dockerfile_path`) to stamp into the deployment
/// config, `None` when nothing matches. A corrupt archive is rejected
/// here — the pipeline's in-container extract would only fail later.
async fn detect_upload_preset(path: &std::path::Path) -> ApiResult<Option<Value>> {
    let listing = tokio::process::Command::new("tar")
        .args(["-tzf"])
        .arg(path)
        .output()
        .await
        .map_err(ApiError::internal)?;
    if !listing.status.success() {
        return Err(ApiError::bad_request("invalid gzip archive"));
    }
    let raw_lines: Vec<String> = String::from_utf8_lossy(&listing.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .collect();
    let files: Vec<String> = raw_lines
        .iter()
        .map(|l| l.trim_start_matches("./").to_string())
        .filter(|l| !l.is_empty() && !l.ends_with('/'))
        .collect();
    // Package manager + framework checks mirror creation-time detection:
    // root-level entries only (monorepo root_dir is a deployment concern).
    let root: Vec<String> = files.iter().filter(|f| !f.contains('/')).cloned().collect();

    // `tar -x` matches member names verbatim — a `./package.json` archive
    // (GNU tar's default when archiving `.`) is not `package.json`.
    let package_json = raw_lines
        .iter()
        .find(|l| l.trim_start_matches("./") == "package.json")
        .cloned();
    let package_json = if let Some(member) = package_json {
        let out = tokio::process::Command::new("tar")
            .args(["-xzOf"])
            .arg(path)
            .arg(&member)
            .output()
            .await
            .map_err(ApiError::internal)?;
        Some(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        None
    };

    let mut config = json!({});
    let refs: Vec<&str> = root.iter().map(String::as_str).collect();
    if let Some(preset) = runway_core::presets::detect(&refs, package_json.as_deref()) {
        crate::routes::projects::apply_preset(&mut config, preset);
        runway_core::presets::adjust_for_pm(
            &mut config,
            runway_core::presets::package_manager(&refs),
        );
        return Ok(Some(config));
    }
    if root.iter().any(|f| f == "Dockerfile") {
        config["dockerfile_path"] = "Dockerfile".into();
        return Ok(Some(config));
    }
    Ok(None)
}

/// `vercel.json` maps onto the runway.json contract — when an upload
/// carries one at archive root (and no runway.json), synthesize a
/// runway.json into the tarball so in-container `readcfg` and the SWS
/// config path consume it unchanged. Returns the translated document.
async fn import_vercel_json(path: &std::path::Path) -> ApiResult<Option<Value>> {
    let listing = tokio::process::Command::new("tar")
        .args(["-tzf"])
        .arg(path)
        .output()
        .await
        .map_err(ApiError::internal)?;
    if !listing.status.success() {
        return Ok(None); // corrupt archives are rejected by detect_upload_preset
    }
    let raw_lines: Vec<String> = String::from_utf8_lossy(&listing.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .collect();
    let root_member = |name: &str| {
        raw_lines
            .iter()
            .find(|l| l.trim_start_matches("./") == name)
            .cloned()
    };
    if root_member("runway.json").is_some() {
        return Ok(None); // explicit runway.json wins
    }
    let Some(member) = root_member("vercel.json") else {
        return Ok(None);
    };

    let out = tokio::process::Command::new("tar")
        .args(["-xzOf"])
        .arg(path)
        .arg(&member)
        .output()
        .await
        .map_err(ApiError::internal)?;
    let vj: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| ApiError::bad_request("invalid vercel.json"))?;

    // Translatable keys only; vercel-only fields (framework, devCommand,
    // regions, functions) are dropped — preset detection covers the rest.
    let mut rj = serde_json::Map::new();
    fn str_key<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
        v.get(k).and_then(|x| x.as_str()).filter(|s| !s.is_empty())
    }
    let cmd = [str_key(&vj, "installCommand"), str_key(&vj, "buildCommand")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" && ");
    if !cmd.is_empty() {
        rj.insert("build_command".into(), cmd.into());
    }
    if let Some(o) = str_key(&vj, "outputDirectory") {
        rj.insert("output_directory".into(), o.into());
    }
    for k in ["rewrites", "redirects", "headers"] {
        if let Some(v) = vj.get(k) {
            rj.insert(k.into(), v.clone());
        }
    }
    if rj.is_empty() {
        return Ok(None);
    }

    // Repack: extract, add runway.json, recompress atomically.
    let dir = path
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join(format!(
            "{}.import",
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("upload")
        ));
    let _ = tokio::fs::remove_dir_all(&dir).await;
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(ApiError::internal)?;
    let cleanup = |dir: &std::path::Path| {
        let dir = dir.to_path_buf();
        async move {
            let _ = tokio::fs::remove_dir_all(&dir).await;
        }
    };
    let status = tokio::process::Command::new("tar")
        .args(["-xzf"])
        .arg(path)
        .arg("-C")
        .arg(&dir)
        .status()
        .await
        .map_err(ApiError::internal)?;
    if !status.success() {
        cleanup(&dir).await;
        return Err(ApiError::bad_request("vercel.json import: extract failed"));
    }
    tokio::fs::write(
        dir.join("runway.json"),
        serde_json::to_vec_pretty(&Value::Object(rj.clone())).map_err(ApiError::internal)?,
    )
    .await
    .map_err(ApiError::internal)?;
    let tmp_out = dir.with_extension("tgz");
    let status = tokio::process::Command::new("tar")
        .args(["-czf"])
        .arg(&tmp_out)
        .arg("-C")
        .arg(&dir)
        .arg(".")
        .status()
        .await
        .map_err(ApiError::internal)?;
    cleanup(&dir).await;
    if !status.success() {
        let _ = tokio::fs::remove_file(&tmp_out).await;
        return Err(ApiError::bad_request("vercel.json import: repack failed"));
    }
    tokio::fs::rename(&tmp_out, path)
        .await
        .map_err(ApiError::internal)?;
    Ok(Some(Value::Object(rj)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::{HeaderMap, HeaderValue, CONTENT_SECURITY_POLICY, X_FRAME_OPTIONS};

    #[test]
    fn frame_block_reason_handles_xfo_and_csp_precedence() {
        let dash = "https://rw.tdvorak.dev";

        let mut h = HeaderMap::new();
        assert_eq!(frame_block_reason(&h, "https://app.test", dash), None);

        h.insert(X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        assert!(frame_block_reason(&h, "https://app.test", dash).is_some());

        h.insert(X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN"));
        assert!(frame_block_reason(&h, "https://app.test", dash).is_some());
        assert_eq!(frame_block_reason(&h, dash, dash), None);

        // CSP frame-ancestors overrides X-Frame-Options in modern browsers.
        h.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors https://rw.tdvorak.dev"),
        );
        assert_eq!(frame_block_reason(&h, "https://app.test", dash), None);

        h.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors https://*.tdvorak.dev"),
        );
        assert_eq!(frame_block_reason(&h, "https://app.test", dash), None);

        h.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors 'self'"),
        );
        assert!(frame_block_reason(&h, "https://app.test", dash).is_some());

        // Multiple CSP headers intersect.
        h.append(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("frame-ancestors *"),
        );
        assert!(frame_block_reason(&h, "https://app.test", dash).is_some());
    }
}
