//! `/api` surface: API keys, deploy-token deploy endpoint.
//! The deploy endpoint is the CI/git-agnostic trigger (`dp_` token).

use axum::extract::State;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, ETAG, IF_NONE_MATCH, VARY};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::deploy;
use runway_core::models::ApiKey;
use runway_core::slugify::token_hex;

use crate::auth::{verify_deploy_token, AuthUser, KEY_SCOPES};
use crate::error::{ApiError, ApiResult};
use crate::routes::deployments::trigger_deployment;
use crate::routes::projects::accessible_project;
use crate::state::AppState;

// ---------------------------------------------------------------------------
// Weak ETag JSON responses (private, cookie and bearer scoped)
// ---------------------------------------------------------------------------

/// Weak ETag comparison per RFC 9110: ignore the W/ prefix and compare the
/// quoted opaque tag; `*` matches any existing representation.
fn etag_matches(if_none_match: &str, etag: &str) -> bool {
    let target = etag.trim().strip_prefix("W/").unwrap_or(etag.trim());
    if_none_match.split(',').map(str::trim).any(|candidate| {
        candidate == "*" || candidate.strip_prefix("W/").unwrap_or(candidate) == target
    })
}

fn etag_for(bytes: &[u8]) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(bytes);
    format!("W/\"{}\"", hex::encode(&digest[..16]))
}

fn etag_response(headers: &HeaderMap, etag: &str, bytes: Vec<u8>) -> ApiResult<Response> {
    let matched = headers
        .get(IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|inm| etag_matches(inm, etag));
    let builder = Response::builder()
        .status(if matched {
            StatusCode::NOT_MODIFIED
        } else {
            StatusCode::OK
        })
        .header(CONTENT_TYPE, "application/json")
        .header(ETAG, etag)
        .header(CACHE_CONTROL, "private, no-cache")
        .header(VARY, "Cookie, Authorization");
    let response = if matched {
        builder
            .body(axum::body::Body::empty())
            .map_err(ApiError::internal)?
    } else {
        builder
            .body(axum::body::Body::from(bytes))
            .map_err(ApiError::internal)?
    };
    Ok(response)
}

/// Serialize a JSON body once, attach a weak ETag and answer `304 Not
/// Modified` when the client already has it. Always private/no-cache
/// with `Vary: Cookie, Authorization` so shared caches never mix cookie
/// sessions and bearer-authenticated API key principals.
#[cfg(test)]
pub(crate) fn json_etag_response(headers: &HeaderMap, body: Value) -> ApiResult<Response> {
    let bytes = serde_json::to_vec(&body).map_err(ApiError::internal)?;
    let etag = etag_for(&bytes);
    etag_response(headers, &etag, bytes)
}

/// Return a cached private ETag response when the global generation is
/// unchanged. Skips all SQL and serialization on repeat polls.
pub(crate) fn cached_etag_response(
    state: &AppState,
    key: &str,
    headers: &HeaderMap,
) -> Option<Response> {
    let entry = state.etag_cache.get(key, runway_core::events::revision())?;
    etag_response(headers, &entry.etag, entry.body).ok()
}

/// Serialize, cache, and answer a private ETag response. `generation`
/// must be captured before reading the database so a concurrent mutation
/// invalidates the entry.
pub(crate) fn store_etag_response(
    state: &AppState,
    key: String,
    generation: u64,
    headers: &HeaderMap,
    body: &Value,
) -> ApiResult<Response> {
    let bytes = serde_json::to_vec(body).map_err(ApiError::internal)?;
    let etag = etag_for(&bytes);
    state.etag_cache.put(
        key,
        crate::state::CachedEtag {
            generation,
            etag: etag.clone(),
            body: bytes.clone(),
            at: std::time::Instant::now(),
        },
    );
    etag_response(headers, &etag, bytes)
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateKey {
    pub name: String,
    /// Restrict the key to one project.
    pub project_id: Option<String>,
    /// Any of `read`, `deploy`, `env`, `manage`. Omitted or empty defaults
    /// to read-only; writes are opt-in.
    #[serde(default)]
    pub scopes: Vec<String>,
}

pub async fn create_key(
    user: AuthUser,
    State(state): State<AppState>,
    Json(body): Json<CreateKey>,
) -> ApiResult<Response> {
    if let Some(bad) = body
        .scopes
        .iter()
        .find(|s| !KEY_SCOPES.contains(&s.as_str()))
    {
        return Err(ApiError::bad_request(format!(
            "unknown scope '{bad}' — use {}",
            KEY_SCOPES.join(", ")
        )));
    }
    if let Some(pid) = &body.project_id {
        accessible_project(&state, user.user.id, pid).await?;
    }
    // New keys are read-only unless the caller opts into write scopes. A
    // key asking for every scope with no project limit is a full-access
    // account key, stored with the legacy empty scopes list.
    let scopes: Vec<String> = if body.scopes.is_empty() {
        vec!["read".to_string()]
    } else if body.project_id.is_none()
        && KEY_SCOPES
            .iter()
            .all(|scope| body.scopes.iter().any(|s| s == scope))
    {
        Vec::new()
    } else {
        body.scopes.clone()
    };
    let (raw, hash) = ApiKey::generate();
    let id = token_hex(16);
    sqlx::query(
        "INSERT INTO api_key (id, user_id, name, token, project_id, scopes)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&id)
    .bind(user.user.id)
    .bind(&body.name)
    .bind(&hash)
    .bind(&body.project_id)
    .bind(json!(scopes))
    .execute(&state.db)
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": id, "token": raw, "scopes": scopes })),
    )
        .into_response())
}

pub async fn list_keys(user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    let keys: Vec<ApiKey> =
        sqlx::query_as("SELECT * FROM api_key WHERE user_id = $1 ORDER BY created_at DESC")
            .bind(user.user.id)
            .fetch_all(&state.db)
            .await?;
    let items: Vec<_> = keys
        .iter()
        .map(|k| {
            json!({
                "id": k.id,
                "name": k.name,
                "status": k.status,
                "project_id": k.project_id,
                "scopes": k.scopes,
                "last_used_at": k.last_used_at,
                "last_connected_at": k.last_connected_at,
                "created_at": k.created_at,
            })
        })
        .collect();
    Ok(Json(json!({ "keys": items })).into_response())
}

pub async fn revoke_key(
    user: AuthUser,
    State(state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> ApiResult<Response> {
    sqlx::query("UPDATE api_key SET status = 'revoked' WHERE id = $1 AND user_id = $2")
        .bind(&id)
        .bind(user.user.id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// POST /api/deploy — deploy-token trigger (CI).
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct DeployRequest {
    /// Defaults to the token's project.
    pub project_id: Option<String>,
    /// Defaults to the production branch.
    pub branch: Option<String>,
}

pub async fn api_deploy(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Option<Json<DeployRequest>>,
) -> ApiResult<Response> {
    let token = headers
        .get("X-Deploy-Token")
        .and_then(|v| v.to_str().ok())
        .map(String::from)
        .or_else(|| {
            headers
                .get(axum::http::header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer ").map(String::from))
                .filter(|t| t.starts_with("rw_") || t.starts_with("dp_"))
        })
        .ok_or_else(|| ApiError::unauthorized("deploy token required"))?;
    let token = verify_deploy_token(&state, &token).await?;

    let body = body.map(|b| b.0);
    let project_id = body
        .as_ref()
        .and_then(|b| b.project_id.clone())
        .unwrap_or_else(|| token.project_id.clone());
    if project_id != token.project_id {
        return Err(ApiError::forbidden("token not scoped to this project"));
    }
    let project = deploy::get_project(&state.db, &project_id)
        .await?
        .ok_or_else(|| ApiError::not_found("project"))?;
    let branch = body
        .and_then(|b| b.branch)
        .filter(|b| !b.is_empty())
        .unwrap_or_else(|| {
            if project.repo_branch.is_empty() {
                "main".into()
            } else {
                project.repo_branch.clone()
            }
        });

    let env = project
        .environment_for_branch(&branch)
        .ok_or_else(|| ApiError::bad_request("no environment matches branch"))?;
    if !token.can_deploy_environment(&env.id) {
        return Err(ApiError::forbidden("token cannot deploy this environment"));
    }

    let idem = headers.get("idempotency-key").and_then(|v| v.to_str().ok());
    let (dep, replayed) = trigger_deployment(&state, &project, &branch, "api", None, idem).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "id": dep.id,
            "status": dep.status,
            "idempotent_replay": replayed,
            "url": dep.url(project.slug.as_deref().unwrap_or(&project.id), &state.settings),
        })),
    )
        .into_response())
}

// ---------------------------------------------------------------------------
// OpenAPI
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Agent docs (llms.txt / docs.json / llms-full.txt)
// ---------------------------------------------------------------------------

/// Embedded docs served to agents — same files shipped in the repo.
const DOC_PAGES: &[(&str, &str)] = &[
    ("docs/README.md", include_str!("../../../../docs/README.md")),
    ("docs/agents.md", include_str!("../../../../docs/agents.md")),
    ("docs/cli.md", include_str!("../../../../docs/cli.md")),
    ("docs/mcp.md", include_str!("../../../../docs/mcp.md")),
    (
        "docs/api-coverage.md",
        include_str!("../../../../docs/api-coverage.md"),
    ),
    (
        "docs/self-hosting.md",
        include_str!("../../../../docs/self-hosting.md"),
    ),
    (
        "docs/presets.md",
        include_str!("../../../../docs/presets.md"),
    ),
    (
        "docs/runway-json.md",
        include_str!("../../../../docs/runway-json.md"),
    ),
    (
        "docs/service-plane.md",
        include_str!("../../../../docs/service-plane.md"),
    ),
    ("docs/limits.md", include_str!("../../../../docs/limits.md")),
    (
        "docs/vercel-migration.md",
        include_str!("../../../../docs/vercel-migration.md"),
    ),
    ("docs/webmcp.md", include_str!("../../../../docs/webmcp.md")),
    (
        "docs/external-dependencies.md",
        include_str!("../../../../docs/external-dependencies.md"),
    ),
    (
        "docs/adr-function-isolation.md",
        include_str!("../../../../docs/adr-function-isolation.md"),
    ),
    (
        "docs/integration-roadmap.md",
        include_str!("../../../../docs/integration-roadmap.md"),
    ),
    (
        "docs/agents/landing.md",
        include_str!("../../../../docs/agents/landing.md"),
    ),
    (
        "docs/agents/playbook.md",
        include_str!("../../../../docs/agents/playbook.md"),
    ),
    (
        "docs/user/README.md",
        include_str!("../../../../docs/user/README.md"),
    ),
];
const LLMS_TXT: &str = include_str!("../../../../llms.txt");

fn heading_anchor(text: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in text.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

/// Parse markdown headings (ignoring fenced code blocks) into
/// `{text, level, anchor}` entries.
fn doc_headings(body: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let level = line.chars().take_while(|c| *c == '#').count();
        if !(1..=6).contains(&level) {
            continue;
        }
        let rest = &line[level..];
        if !rest.starts_with(' ') {
            continue;
        }
        let text = rest.trim().trim_end_matches('#').trim();
        if text.is_empty() {
            continue;
        }
        out.push(json!({
            "text": text,
            "level": level,
            "anchor": heading_anchor(text),
        }));
    }
    out
}

/// `GET /docs.json` — page index + heading anchors for external agents.
pub async fn docs_json() -> Response {
    let pages: Vec<Value> = DOC_PAGES
        .iter()
        .map(|(path, body)| {
            let headings = doc_headings(body);
            let title = headings
                .first()
                .and_then(|h| h["text"].as_str())
                .unwrap_or(path);
            json!({ "path": path, "title": title, "headings": headings })
        })
        .collect();
    Json(json!({ "pages": pages })).into_response()
}

/// `GET /llms.txt` — concise agent entry point.
pub async fn llms_txt() -> Response {
    (
        [(
            axum::http::header::CONTENT_TYPE,
            "text/plain; charset=utf-8",
        )],
        LLMS_TXT,
    )
        .into_response()
}

/// `GET /llms-full.txt` — every embedded doc concatenated.
pub async fn llms_full() -> Response {
    let mut out = String::new();
    for (path, body) in DOC_PAGES {
        out.push_str(&format!("# {path}\n\n{body}\n\n---\n\n"));
    }
    (
        [(
            axum::http::header::CONTENT_TYPE,
            "text/plain; charset=utf-8",
        )],
        out,
    )
        .into_response()
}

/// `GET /api/v1/openapi.json` — machine-readable API surface for agents.
/// Built from the checked-in `api_surface.json` inventory so every route
/// has a summary and CLI/MCP decision in the live contract.
pub async fn openapi() -> Response {
    Json(crate::api_surface::openapi_document()).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn weak_etag_comparison_handles_lists_and_wildcard() {
        let etag = "W/\"abc123\"";
        assert!(etag_matches("W/\"abc123\"", etag));
        assert!(etag_matches("\"other\", W/\"abc123\"", etag));
        assert!(etag_matches("\"abc123\"", etag));
        assert!(etag_matches("*", etag));
        assert!(!etag_matches("\"other\"", etag));
        assert!(!etag_matches("", etag));
    }

    #[tokio::test]
    async fn openapi_and_docs_cover_phase11_surfaces() {
        let openapi = super::openapi().await;
        let bytes = axum::body::to_bytes(openapi.into_body(), 256 * 1024)
            .await
            .unwrap();
        let doc: Value = serde_json::from_slice(&bytes).unwrap();
        for path in [
            "/api/v1/admin/dependencies",
            "/api/v1/events/tower",
            "/api/v1/deployments/{id}/manifest",
            "/api/v1/deployments/{id}/source",
            "/api/v1/teams/{id}/kern",
            "/api/v1/projects/{id}/usage",
            "/api/v1/projects/{id}/speed",
            "/api/v1/projects/{id}/analytics",
        ] {
            assert!(
                doc["paths"].get(path).is_some(),
                "missing OpenAPI path {path}"
            );
        }
        let docs = super::docs_json().await;
        let bytes = axum::body::to_bytes(docs.into_body(), 256 * 1024)
            .await
            .unwrap();
        let index: Value = serde_json::from_slice(&bytes).unwrap();
        assert!(index["pages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["path"] == "docs/external-dependencies.md"));
    }

    #[tokio::test]
    async fn json_etag_response_returns_304_with_private_headers() {
        let headers = HeaderMap::new();
        let first = match json_etag_response(&headers, json!({ "ok": true })) {
            Ok(r) => r,
            Err(e) => panic!("etag response failed: {}", e.message),
        };
        assert_eq!(first.status(), StatusCode::OK);
        assert_eq!(
            first
                .headers()
                .get(CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("private, no-cache")
        );
        assert_eq!(
            first.headers().get(VARY).and_then(|v| v.to_str().ok()),
            Some("Cookie, Authorization")
        );
        let etag = first
            .headers()
            .get(ETAG)
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        assert!(etag.starts_with("W/\""));
        let mut conditional = HeaderMap::new();
        conditional.insert(
            IF_NONE_MATCH,
            HeaderValue::from_str(&format!("W/\"stale\", {etag}")).unwrap(),
        );
        let second = match json_etag_response(&conditional, json!({ "ok": true })) {
            Ok(r) => r,
            Err(e) => panic!("etag response failed: {}", e.message),
        };
        assert_eq!(second.status(), StatusCode::NOT_MODIFIED);
        let body = axum::body::to_bytes(second.into_body(), 1024)
            .await
            .unwrap();
        assert!(body.is_empty());
    }
}
