//! Instance admin endpoints — currently the sign-up allowlist.
//! Port of devpush `routers/admin.py` fragment=allowlist handlers.
//! Superadmin rule is devpush's: `user.id == 1` (the first account).

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// devpush `is_superadmin`: the first registered account administers
/// the instance.
pub(crate) fn is_superadmin_id(user_id: i64) -> bool {
    user_id == 1
}

pub(crate) fn require_superadmin(user: &AuthUser) -> ApiResult<()> {
    if is_superadmin_id(user.user.id) {
        Ok(())
    } else {
        Err(ApiError::forbidden("instance admin required"))
    }
}

/// `GET /api/v1/admin/allowlist` — all rules, newest first.
pub async fn list_allowlist(user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let rows: Vec<(i64, String, String, String)> = sqlx::query_as(
        "SELECT id, type, value, created_at::text FROM allowlist ORDER BY created_at DESC",
    )
    .fetch_all(&state.db)
    .await?;
    let rules: Vec<Value> = rows
        .into_iter()
        .map(|(id, ty, value, created_at)| {
            json!({"id": id, "type": ty, "value": value, "created_at": created_at})
        })
        .collect();
    Ok(Json(json!({ "rules": rules })).into_response())
}

#[derive(Deserialize)]
pub struct AddAllowlistRule {
    /// `email` | `domain` | `pattern`.
    pub r#type: String,
    pub value: String,
}

fn valid_rule(ty: &str, value: &str) -> ApiResult<String> {
    let value = match ty {
        "email" => value.trim().to_lowercase(),
        "domain" => value.trim().trim_start_matches("@").to_lowercase(),
        "pattern" => value.trim().to_string(),
        _ => return Err(ApiError::bad_request("type must be email|domain|pattern")),
    };
    if value.is_empty() {
        return Err(ApiError::bad_request("value required"));
    }
    if ty == "email" && !value.contains('@') {
        return Err(ApiError::bad_request("email value must contain @"));
    }
    if ty == "domain" && (value.contains('@') || value.contains('/')) {
        return Err(ApiError::bad_request("invalid domain"));
    }
    if ty == "pattern" && regex::Regex::new(&value).is_err() {
        return Err(ApiError::bad_request("invalid regex pattern"));
    }
    Ok(value)
}

/// `POST /api/v1/admin/allowlist` — add a rule.
pub async fn add_allowlist_rule(
    user: AuthUser,
    State(state): State<AppState>,
    Json(body): Json<AddAllowlistRule>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let value = valid_rule(&body.r#type, &body.value)?;
    let row: (i64,) =
        sqlx::query_as("INSERT INTO allowlist (type, value) VALUES ($1, $2) RETURNING id")
            .bind(&body.r#type)
            .bind(&value)
            .fetch_one(&state.db)
            .await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id": row.0, "type": body.r#type, "value": value})),
    )
        .into_response())
}

/// `DELETE /api/v1/admin/allowlist/{id}` — remove a rule.
pub async fn delete_allowlist_rule(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let res = sqlx::query("DELETE FROM allowlist WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("allowlist rule"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Remote Docker nodes — port of devpush `routers/admin.py`
// fragment=remote_nodes handlers + RemoteNodeService.
// ---------------------------------------------------------------------------

fn node_json(n: &runway_core::models::RemoteNode) -> Value {
    json!({
        "id": n.id,
        "name": n.name,
        "host": n.host,
        "docker_url": n.docker_url,
        "labels": n.labels,
        "status": n.status,
        "max_deployments": n.max_deployments,
        "meta": n.meta,
        "tls": n.tls_cert.is_some(),
        "created_at": n.created_at,
        "updated_at": n.updated_at,
    })
}

/// `GET /api/v1/admin/nodes` — all nodes, newest first.
pub async fn list_nodes(user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let nodes: Vec<runway_core::models::RemoteNode> =
        sqlx::query_as("SELECT * FROM remote_node ORDER BY created_at DESC")
            .fetch_all(&state.db)
            .await?;
    let out: Vec<Value> = nodes.iter().map(node_json).collect();
    Ok(Json(json!({ "nodes": out })).into_response())
}

#[derive(Deserialize)]
pub struct CreateNode {
    pub name: String,
    pub host: String,
    /// e.g. `tcp://node.example:2375` (or `unix://`/`docker-proxy` for local).
    pub docker_url: String,
    #[serde(default)]
    pub labels: Vec<String>,
    pub max_deployments: Option<i32>,
}

/// `POST /api/v1/admin/nodes`.
pub async fn create_node(
    user: AuthUser,
    State(state): State<AppState>,
    Json(body): Json<CreateNode>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let name = body.name.trim();
    let host = body.host.trim();
    let url = body.docker_url.trim();
    if name.is_empty() || host.is_empty() || url.is_empty() {
        return Err(ApiError::bad_request(
            "name, host and docker_url are required",
        ));
    }
    let node: runway_core::models::RemoteNode = sqlx::query_as(
        "INSERT INTO remote_node (id, name, host, docker_url, labels,
                                  max_deployments)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    )
    .bind(runway_core::slugify::token_hex(16))
    .bind(name)
    .bind(host)
    .bind(url)
    .bind(json!(body.labels))
    .bind(body.max_deployments.unwrap_or(10))
    .fetch_one(&state.db)
    .await?;
    Ok((StatusCode::CREATED, Json(node_json(&node))).into_response())
}

/// Bounded dockerd probe — bollard's own request timeout is 120s, far too
/// long to leave an admin hanging on an unreachable host.
async fn probe_node(
    node: &runway_core::models::RemoteNode,
    crypto: &runway_core::crypto::Crypto,
) -> bool {
    let client = match runway_core::docker::node_docker_client(node, crypto) {
        Ok(c) => c,
        Err(_) => return false,
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), client.ping())
        .await
        .map(|r| r.is_ok())
        .unwrap_or(false)
}

/// `POST /api/v1/admin/nodes/{id}/health` — probe the node and persist
/// the observed status (devpush check_node_health + status update).
pub async fn check_node(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let node: Option<runway_core::models::RemoteNode> =
        sqlx::query_as("SELECT * FROM remote_node WHERE id = $1")
            .bind(&id)
            .fetch_optional(&state.db)
            .await?;
    let Some(node) = node else {
        return Err(ApiError::not_found("node"));
    };
    let healthy = probe_node(&node, &state.crypto).await;
    let status = if healthy { "online" } else { "offline" };
    let updated: runway_core::models::RemoteNode = sqlx::query_as(
        "UPDATE remote_node SET status = $2, updated_at = now()
         WHERE id = $1 RETURNING *",
    )
    .bind(&id)
    .bind(status)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(node_json(&updated)).into_response())
}

/// `DELETE /api/v1/admin/nodes/{id}` — projects keep working: the FK is
/// `ON DELETE SET NULL` so assignments silently fall back to local.
pub async fn delete_node(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let res = sqlx::query("DELETE FROM remote_node WHERE id = $1")
        .bind(&id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("node"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `POST /api/v1/admin/nodes/{id}/tls` — generate a dedicated CA plus
/// server/client certs. Client material is stored on the node row; the
/// server bundle is returned once for the operator to install on dockerd.
pub async fn provision_node_tls(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let node: Option<runway_core::models::RemoteNode> =
        sqlx::query_as("SELECT * FROM remote_node WHERE id = $1")
            .bind(&id)
            .fetch_optional(&state.db)
            .await?;
    let Some(node) = node else {
        return Err(ApiError::not_found("node"));
    };
    let bundle = runway_core::node_tls::generate_node_tls(&node.host)
        .map_err(|e| ApiError::internal(e.to_string()))?;
    let node: runway_core::models::RemoteNode = sqlx::query_as(
        "UPDATE remote_node SET tls_ca = $2, tls_cert = $3, tls_key = $4,
         updated_at = now() WHERE id = $1 RETURNING *",
    )
    .bind(&id)
    .bind(state.crypto.encrypt_field(&bundle.ca_pem)?)
    .bind(state.crypto.encrypt_field(&bundle.client_cert_pem)?)
    .bind(state.crypto.encrypt_field(&bundle.client_key_pem)?)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "node": node_json(&node),
        "ca_pem": bundle.ca_pem,
        "server_cert_pem": bundle.server_cert_pem,
        "server_key_pem": bundle.server_key_pem,
        "dockerd": {
            "tlsverify": true,
            "tlscacert": "/etc/docker/runway/ca.pem",
            "tlscert": "/etc/docker/runway/server.pem",
            "tlskey": "/etc/docker/runway/server-key.pem",
            "host": "tcp://0.0.0.0:2376",
        },
    }))
    .into_response())
}

/// `DELETE /api/v1/admin/nodes/{id}/tls` — drop the stored client
/// material; the node falls back to its plain `docker_url`.
pub async fn clear_node_tls(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let res = sqlx::query(
        "UPDATE remote_node SET tls_ca = NULL, tls_cert = NULL, tls_key = NULL,
         updated_at = now() WHERE id = $1",
    )
    .bind(&id)
    .execute(&state.db)
    .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("node"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Token-gated enrollment — the install line on a node generates its own
// mTLS material and posts it back; the node waits for an admin to approve.
// ---------------------------------------------------------------------------

fn token_hash(token: &str) -> String {
    use sha2::Digest;
    let mut h = sha2::Sha256::new();
    h.update(token.as_bytes());
    hex::encode(h.finalize())
}

#[derive(Deserialize)]
pub struct CreateNodeToken {
    pub name: Option<String>,
    /// Hours the token works for — 24 default, max 720 (30d).
    pub expires_hours: Option<i64>,
}

/// `POST /api/v1/admin/nodes/tokens` — mint an enrollment token. The raw
/// token is returned once; only its sha256 is stored.
pub async fn create_node_token(
    user: AuthUser,
    State(state): State<AppState>,
    Json(body): Json<CreateNodeToken>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let hours = body.expires_hours.unwrap_or(24).clamp(1, 720);
    let token = format!("rnod_{}", runway_core::slugify::token_hex(24));
    let id = runway_core::slugify::token_hex(16);
    sqlx::query(
        "INSERT INTO node_token (id, name, token_hash, created_by, expires_at)
         VALUES ($1,$2,$3,$4, now() + make_interval(hours => $5))",
    )
    .bind(&id)
    .bind(body.name.unwrap_or_default().trim())
    .bind(token_hash(&token))
    .bind(user.user.id)
    .bind(hours as i32)
    .execute(&state.db)
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": id, "token": token, "expires_hours": hours })),
    )
        .into_response())
}

#[derive(sqlx::FromRow)]
struct NodeTokenRow {
    id: String,
    name: String,
    expires_at: chrono::DateTime<chrono::Utc>,
    revoked_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// `GET /api/v1/admin/nodes/tokens` — tokens with live expiry, newest first.
pub async fn list_node_tokens(
    user: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let rows: Vec<NodeTokenRow> = sqlx::query_as(
        "SELECT id, name, expires_at, revoked_at FROM node_token
             ORDER BY created_at DESC",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "tokens": rows.iter().map(|t| json!({
            "id": t.id, "name": t.name, "expires_at": t.expires_at,
            "revoked": t.revoked_at.is_some(),
            "expired": t.expires_at < chrono::Utc::now(),
        })).collect::<Vec<_>>()
    }))
    .into_response())
}

/// `DELETE /api/v1/admin/nodes/tokens/{id}` — revoke; waiting nodes that
//  checked in on it stay until individually rejected.
pub async fn revoke_node_token(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let res = sqlx::query("UPDATE node_token SET revoked_at = now() WHERE id = $1")
        .bind(&id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("token"));
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// `POST /api/v1/admin/nodes/{id}/approve` — waiting → health-probed.
/// The node ends `online` or `offline` like a manual check.
pub async fn approve_node(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let node: Option<runway_core::models::RemoteNode> =
        sqlx::query_as("SELECT * FROM remote_node WHERE id = $1")
            .bind(&id)
            .fetch_optional(&state.db)
            .await?;
    let Some(node) = node else {
        return Err(ApiError::not_found("node"));
    };
    if node.status != "waiting" {
        return Err(ApiError::bad_request("node is not waiting"));
    }
    let healthy = probe_node(&node, &state.crypto).await;
    let status = if healthy { "online" } else { "offline" };
    let updated: runway_core::models::RemoteNode = sqlx::query_as(
        "UPDATE remote_node SET status = $2, updated_at = now()
         WHERE id = $1 RETURNING *",
    )
    .bind(&id)
    .bind(status)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(node_json(&updated)).into_response())
}

#[derive(Deserialize)]
pub struct NodeCheckin {
    pub token: String,
    pub name: Option<String>,
    /// Address the daemon's TLS port is reachable on.
    pub host: String,
    pub port: Option<u16>,
    pub tls_ca: String,
    pub tls_cert: String,
    pub tls_key: String,
    /// Inventory; absent on a rerun keeps the previously reported values.
    pub meta: Option<Value>,
}

/// `POST /api/v1/nodes/checkin` — public, authenticated by the enrollment
/// token alone. The install script calls this after configuring dockerd;
/// the node lands `waiting` until an admin approves it. A repeat checkin
/// from the same host+token updates the row, so reruns are idempotent.
pub async fn node_checkin(
    State(state): State<AppState>,
    Json(body): Json<NodeCheckin>,
) -> ApiResult<Response> {
    let hash = token_hash(&body.token);
    let tok: Option<(
        String,
        chrono::DateTime<chrono::Utc>,
        Option<chrono::DateTime<chrono::Utc>>,
    )> = sqlx::query_as("SELECT id, expires_at, revoked_at FROM node_token WHERE token_hash = $1")
        .bind(&hash)
        .fetch_optional(&state.db)
        .await?;
    let Some((token_id, expires, revoked)) = tok else {
        return Err(ApiError::forbidden("invalid node token"));
    };
    if revoked.is_some() {
        return Err(ApiError::forbidden("node token revoked"));
    }
    if expires < chrono::Utc::now() {
        return Err(ApiError::forbidden("node token expired"));
    }
    let host = body.host.trim();
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
        || body.tls_ca.trim().is_empty()
        || body.tls_cert.trim().is_empty()
        || body.tls_key.trim().is_empty()
    {
        return Err(ApiError::bad_request(
            "host (IP/DNS name), tls_ca, tls_cert, tls_key required",
        ));
    }
    let port = body.port.unwrap_or(2376);
    let docker_url = format!("tcp://{host}:{port}");
    let name = match body.name {
        Some(n) if !n.trim().is_empty() => n.trim().to_string(),
        _ => host.to_string(),
    };
    // Rerun: same host + token updates the row instead of duplicating it.
    let existing: Option<(String,)> =
        sqlx::query_as("SELECT id FROM remote_node WHERE host = $1 AND token_id = $2")
            .bind(host)
            .bind(&token_id)
            .fetch_optional(&state.db)
            .await?;
    let enc_ca = state.crypto.encrypt_field(&body.tls_ca)?;
    let enc_cert = state.crypto.encrypt_field(&body.tls_cert)?;
    let enc_key = state.crypto.encrypt_field(&body.tls_key)?;
    let node: runway_core::models::RemoteNode = if let Some((id,)) = existing {
        sqlx::query_as(
            "UPDATE remote_node SET name = $2, docker_url = $3, tls_ca = $4,
             tls_cert = $5, tls_key = $6, meta = COALESCE($7, meta),
             status = 'waiting', updated_at = now() WHERE id = $1 RETURNING *",
        )
        .bind(&id)
        .bind(&name)
        .bind(&docker_url)
        .bind(&enc_ca)
        .bind(&enc_cert)
        .bind(&enc_key)
        .bind(&body.meta)
        .fetch_one(&state.db)
        .await?
    } else {
        sqlx::query_as(
            "INSERT INTO remote_node (id, name, host, docker_url, tls_ca,
                                      tls_cert, tls_key, meta, status, token_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'{}'::jsonb),'waiting',$9)
             RETURNING *",
        )
        .bind(runway_core::slugify::token_hex(16))
        .bind(&name)
        .bind(host)
        .bind(&docker_url)
        .bind(&enc_ca)
        .bind(&enc_cert)
        .bind(&enc_key)
        .bind(&body.meta)
        .bind(&token_id)
        .fetch_one(&state.db)
        .await?
    };
    Ok((
        StatusCode::CREATED,
        Json(json!({ "ok": true, "node_id": node.id, "status": "waiting" })),
    )
        .into_response())
}

// ---------------------------------------------------------------------------
// Job queue — instance-level inspection + manual retry of failed work.
// Beyond devpush (its admin surface has no queue view).
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct JobsQuery {
    status: Option<String>,
    limit: Option<i64>,
}

type JobRow = (
    i64,
    String,
    String,
    i32,
    Option<String>,
    chrono::DateTime<chrono::Utc>,
    chrono::DateTime<chrono::Utc>,
);

/// `GET /api/v1/admin/jobs[?status=failed&limit=50]` — queue counts by
/// status plus the newest matching rows.
pub async fn list_jobs(
    user: AuthUser,
    State(state): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<JobsQuery>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let counts: Vec<(String, i64)> =
        sqlx::query_as("SELECT status, count(*)::bigint FROM job GROUP BY status ORDER BY status")
            .fetch_all(&state.db)
            .await?;
    let rows: Vec<JobRow> = match &q.status {
        Some(s) => {
            sqlx::query_as(
                "SELECT id, kind, status, attempts, last_error, created_at, updated_at
                 FROM job WHERE status = $1 ORDER BY id DESC LIMIT $2",
            )
            .bind(s)
            .bind(limit)
            .fetch_all(&state.db)
            .await?
        }
        None => {
            sqlx::query_as(
                "SELECT id, kind, status, attempts, last_error, created_at, updated_at
                 FROM job ORDER BY id DESC LIMIT $1",
            )
            .bind(limit)
            .fetch_all(&state.db)
            .await?
        }
    };
    Ok(Json(json!({
        "counts": counts.iter().map(|(s, n)| json!({ "status": s, "count": n })).collect::<Vec<_>>(),
        "jobs": rows.iter().map(|r| json!({
            "id": r.0, "kind": r.1, "status": r.2, "attempts": r.3,
            "last_error": r.4, "created_at": r.5, "updated_at": r.6,
        })).collect::<Vec<_>>(),
    }))
    .into_response())
}

/// `POST /api/v1/admin/jobs/{id}/retry` — requeue a failed job.
/// Resets attempts so max_attempts doesn't immediately re-fail it.
pub async fn retry_job(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let res = sqlx::query(
        "UPDATE job SET status = 'pending', attempts = 0, locked_at = NULL,
         last_error = 'manual retry', updated_at = now()
         WHERE id = $1 AND status = 'failed'",
    )
    .bind(id)
    .execute(&state.db)
    .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("failed job"));
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// `DELETE /api/v1/admin/jobs?status=<done|failed|canceled>` — prune
/// finished jobs. Terminal statuses only; pending/running are refused.
pub async fn prune_jobs(
    user: AuthUser,
    State(state): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let status = q.get("status").map(String::as_str).unwrap_or("");
    if !["done", "failed", "canceled"].contains(&status) {
        return Err(ApiError::bad_request(
            "refusing to prune — status must be done, failed, or canceled",
        ));
    }
    let res = sqlx::query("DELETE FROM job WHERE status = $1")
        .bind(status)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true, "deleted": res.rows_affected() })).into_response())
}

/// `GET /api/v1/admin/dependencies` — live self-sufficiency report.
///
/// Every field is observed or derived from settings; no secret values are
/// ever included. Superadmin only.
pub async fn dependencies(user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    require_superadmin(&user)?;
    Ok(Json(collect_dependencies(&state).await).into_response())
}

/// Shared by the REST route and the MCP `get_platform_dependencies` tool.
pub(crate) async fn collect_dependencies(state: &AppState) -> Value {
    let pg_start = std::time::Instant::now();
    let ping = sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await;
    let ping_ok = ping.is_ok();
    let postgres_ms = if ping_ok {
        pg_start.elapsed().as_millis() as u64
    } else {
        0
    };
    let postgres_version =
        sqlx::query_scalar::<_, String>("SELECT current_setting('server_version')")
            .fetch_one(&state.db)
            .await
            .unwrap_or_else(|_| "unknown".into());

    let (docker_ms, docker_version, traefik_up) = match state.docker.as_ref() {
        Some(docker) => {
            let start = std::time::Instant::now();
            let ping = tokio::time::timeout(std::time::Duration::from_secs(2), docker.ping())
                .await
                .ok()
                .and_then(|r| r.ok());
            let ms = ping.as_ref().map(|_| start.elapsed().as_millis() as u64);
            let version = if ping.is_some() {
                tokio::time::timeout(std::time::Duration::from_secs(2), docker.version())
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .and_then(|v| v.version)
            } else {
                None
            };
            let traefik = if ping.is_some() {
                runway_core::docker::service_container_id(docker, "traefik")
                    .await
                    .is_some()
            } else {
                false
            };
            (ms, version, traefik)
        }
        None => (None, None, false),
    };

    let overrides = read_runner_overrides(&state.settings.data_dir).await;
    let fetch_image = runway_core::presets::fetch_image_resolved(&state.settings.data_dir);
    let functions_base = runway_core::presets::functions_base_resolved(&state.settings.data_dir);
    let fetch_custom = fetch_image.as_deref() != Some(runway_core::presets::FETCH_IMAGE);
    let functions_custom =
        functions_base.as_deref() != Some(runway_core::presets::FUNCTIONS_BASE_TAG);
    let mut devpush_remaining = 0usize;
    let mut overridden = 0usize;
    let mut disabled = 0usize;
    let mut static_web_overridden = false;
    for slug in runway_core::presets::RUNNER_SLUGS {
        let base = runway_core::presets::runner_image(slug);
        let entry = overrides.get(slug);
        let enabled = entry
            .and_then(|e| e.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let custom = entry.and_then(|e| e.get("image")).and_then(|v| v.as_str());
        if !enabled {
            disabled += 1;
        } else if custom.is_some() {
            overridden += 1;
        }
        let resolved = if !enabled {
            None
        } else if let Some(img) = custom {
            Some(img)
        } else {
            base
        };
        if resolved.is_some_and(|img| img.starts_with("ghcr.io/devpushhq/")) {
            devpush_remaining += 1;
        }
        if slug == "static-web"
            && resolved.is_some_and(|img| !img.starts_with("joseluisq/static-web-server"))
        {
            static_web_overridden = true;
        }
    }
    let total_runners = runway_core::presets::RUNNER_SLUGS.len();

    let git_conns: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM gitea_connection)
              + (SELECT count(*) FROM gitlab_connection)
              + (SELECT count(*) FROM bitbucket_connection)",
    )
    .fetch_one(&state.db)
    .await
    .unwrap_or(0);
    let team_kern: i64 = sqlx::query_scalar("SELECT count(*) FROM kern_credential")
        .fetch_one(&state.db)
        .await
        .unwrap_or(0);

    let s = &state.settings;
    let sentry_on = std::env::var("SENTRY_DSN")
        .ok()
        .is_some_and(|v| !v.trim().is_empty());
    let oauth_on = s.oauth_configured("github")
        || s.oauth_configured("google")
        || (s.oidc_client_id.is_some() && s.oidc_discovery_url.is_some());
    let smtp_on = runway_core::mail::smtp_configured(s);
    let kern_on = (s.kern_url.is_some() && s.kern_token.is_some()) || team_kern > 0;
    let cf_on = s.cf_configured();
    let acme_on = !s.disable_tls && s.url_scheme == "https";

    let mut items = Vec::new();
    let mut push = |id: &str,
                    name: &str,
                    layer: &str,
                    control: &str,
                    status: &str,
                    target: &str,
                    note: &str,
                    replacement: &str| {
        items.push(json!({
            "id": id, "name": name, "layer": layer, "control": control,
            "status": status, "target": target, "note": note, "replacement": replacement,
        }));
    };

    // Frontend — all owned at runtime.
    push(
        "fonts",
        "Ubuntu Sans / Mono",
        "Frontend",
        "owned",
        "active",
        "local @fontsource-variable woff2",
        "Bundled with the dashboard; zero font CDN requests",
        "None needed",
    );
    push(
        "icons",
        "Airfield icon set",
        "Frontend",
        "owned",
        "active",
        "dashboard/src/components/icons.tsx",
        "Own 24px SVG set, no icon library",
        "None needed",
    );
    push(
        "docs",
        "Self-hosted docs reader",
        "Frontend",
        "owned",
        "active",
        "/docs.json + /llms-full.txt",
        "Embedded from this repository",
        "None needed",
    );
    push(
        "telemetry",
        "Speed Insights + Analytics",
        "Frontend",
        "owned",
        "active",
        "/_runway-rum -> instance Postgres",
        "First-party RUM and privacy-preserving pageviews",
        "None needed",
    );
    push(
        "sentry",
        "@sentry/react",
        "Frontend",
        "external_saas",
        if sentry_on { "active" } else { "dormant" },
        "VITE_SENTRY_DSN",
        "Optional error reporting; unset leaves the dashboard inert",
        "Leave unset or self-host Rustrak",
    );
    push(
        "cloudflare-insights",
        "Cloudflare Insights CSP",
        "Frontend",
        "external_saas",
        if cf_on { "active" } else { "dormant" },
        "static.cloudflareinsights.com",
        "Only reached when the instance sits behind a Cloudflare proxy",
        "Remove CSP allowlist when not proxied",
    );

    // Backend / self-hosted containers.
    push(
        "docker",
        "Docker Engine",
        "Backend",
        "self_hosted_third_party",
        if docker_ms.is_some() {
            "active"
        } else {
            "unavailable"
        },
        &state.settings.docker_host,
        &format!(
            "Executes builds, app containers and sidecars{}",
            docker_version
                .as_ref()
                .map(|v| format!(" (dockerd {v})"))
                .unwrap_or_default()
        ),
        "Podman or remote Docker API",
    );
    push(
        "docker-socket-proxy",
        "Docker socket proxy",
        "Backend",
        "self_hosted_third_party",
        "active",
        "tecnativa/docker-socket-proxy@sha256:2cfd6b651b35e7721f16a1c7920e2892ba1d24f534c66395881e3777b6335774",
        "Compose privilege boundary so Runway never mounts the raw socket",
        "Mirror image internally",
    );
    push(
        "traefik",
        "Traefik edge router",
        "Backend",
        "self_hosted_third_party",
        if traefik_up { "active" } else { "unavailable" },
        "traefik:v3.6",
        "Reads atomic dynamic YAML files from data_dir/traefik",
        "Mirror image internally",
    );
    push(
        "static-web",
        "Static Web Server",
        "Backend",
        "self_hosted_third_party",
        if static_web_overridden {
            "overridden"
        } else {
            "active"
        },
        "joseluisq/static-web-server:2-alpine",
        "Serves static deployment output directories",
        "Override via runner-overrides.json",
    );
    push(
        "runner-images",
        "Runtime base images",
        "Backend",
        "self_hosted_third_party",
        if devpush_remaining > 0 { "active" } else { "overridden" },
        &format!(
            "{devpush_remaining} of {total_runners} base image slugs still on ghcr.io/devpushhq"
        ),
        &format!(
            "{overridden} custom override(s), {disabled} disabled; static-web overridden={static_web_overridden}"
        ),
        "Mirror or rebuild images and map slugs in data_dir/runner-overrides.json",
    );
    push(
        "fetch-image",
        "Dockerfile source fetch image",
        "Backend",
        "self_hosted_third_party",
        if fetch_image.is_none() {
            "unavailable"
        } else if fetch_custom {
            "overridden"
        } else {
            "active"
        },
        fetch_image
            .as_deref()
            .unwrap_or("disabled in runner-overrides.json"),
        "Pinned alpine/git digest; overridable with fetch_image",
        "Set fetch_image in runner-overrides.json to a mirrored digest",
    );
    push(
        "functions-base",
        "Functions base image (Node + esbuild)",
        "Backend",
        "self_hosted_third_party",
        if functions_base.is_none() {
            "unavailable"
        } else if functions_custom {
            "overridden"
        } else {
            "active"
        },
        functions_base
            .as_deref()
            .unwrap_or("disabled in runner-overrides.json"),
        &format!(
            "Pinned node:24-alpine digest with esbuild@{} baked in; built once per daemon",
            runway_core::presets::ESBUILD_VERSION
        ),
        "Set functions_base in runner-overrides.json to a prebuilt mirrored image",
    );
    push(
        "storage-containers",
        "Provisioned team storage images",
        "Backend",
        "self_hosted_third_party",
        "dormant",
        "postgres:16-alpine, mongo:7, redis:7-alpine, alpine:3",
        "Only pulled when a container storage row is provisioned",
        "Use Phase 10 managed kv/blob primitives",
    );
    push(
        "cloudflare",
        "Cloudflare API + cloudflared",
        "Backend",
        "external_saas",
        if cf_on { "active" } else { "dormant" },
        "api.cloudflare.com/client/v4 + cloudflare/cloudflared:2025.2.0",
        "Optional tunnel and one-click DNS records",
        "Direct IP + ACME or pre-installed cloudflared",
    );
    push(
        "acme",
        "Let's Encrypt ACME",
        "Backend",
        "external_saas",
        if acme_on { "active" } else { "dormant" },
        "TLS-ALPN-01 via Traefik",
        "Only active when serving direct HTTPS certificates",
        "Set DISABLE_TLS=true behind edge TLS",
    );
    push(
        "git-providers",
        "Git providers",
        "Backend",
        "external_saas",
        if state.github.configured() || git_conns > 0 {
            "active"
        } else {
            "dormant"
        },
        "api.github.com / gitlab.com / api.bitbucket.org / self-hosted Gitea",
        &format!(
            "GitHub App configured={}; stored provider connections={git_conns}",
            state.github.configured()
        ),
        "Self-hosted Gitea/Forgejo or upload deploys",
    );
    push(
        "identity",
        "OAuth / OIDC sign-in",
        "Backend",
        "external_saas",
        if oauth_on { "active" } else { "dormant" },
        "GitHub / Google OAuth or OIDC discovery",
        "Built-in Argon2id email+password, TOTP and ak_ keys always work",
        "Use built-in password + TOTP",
    );
    push(
        "smtp",
        "SMTP relay",
        "Backend",
        "external_saas",
        if smtp_on { "active" } else { "dormant" },
        "SMTP_HOST / SMTP_FROM",
        "Magic links, invites and notifications; logs locally when unset",
        "Self-hosted mail relay or log mode",
    );
    push(
        "error-tracking",
        "Sentry / Rustrak",
        "Backend",
        "external_saas",
        if sentry_on { "active" } else { "dormant" },
        "SENTRY_DSN",
        "API + worker error reporting; inert when unset",
        "Self-host Rustrak or leave unset",
    );
    push(
        "kern",
        "KERN remote CI",
        "Backend",
        "self_hosted_third_party",
        if kern_on { "active" } else { "dormant" },
        "RUNWAY_KERN_URL / team kern_credential",
        "Optional remote build offload; local Docker builds always work",
        "Build locally on the Docker host",
    );
    push(
        "hooks",
        "Outbound webhooks and billing hook",
        "Backend",
        "external_saas",
        if s.billing_webhook_url.is_some() {
            "active"
        } else {
            "dormant"
        },
        "project/team webhooks + BILLING_WEBHOOK_URL",
        "Only called when configured by an operator or project owner",
        "Leave unset",
    );

    // Database / storage.
    push(
        "postgres",
        "PostgreSQL",
        "Database",
        "self_hosted_third_party",
        if ping_ok { "active" } else { "unavailable" },
        &format!("postgres:17-alpine (server {postgres_version})"),
        &format!("Sole datastore and job queue; ping {postgres_ms}ms"),
        "Managed Postgres via DATABASE_URL",
    );
    push(
        "filesystem",
        "Local filesystem",
        "Storage",
        "owned",
        "active",
        "DATA_DIR / HOST_DATA_DIR",
        "Logs, uploads, Traefik configs, static output and blob payloads",
        "Back up with scripts/backup.sh",
    );

    // Build / ops.
    push(
        "base-images",
        "Dockerfile base images",
        "Build & Ops",
        "external_registry",
        "dormant",
        "node:22-bookworm-slim, rust:1-bookworm, debian:bookworm-slim",
        "Contacted only when building the Runway image",
        "Mirror in a private registry",
    );
    push(
        "registries",
        "Package registries",
        "Build & Ops",
        "external_registry",
        "dormant",
        "crates.io, registry.npmjs.org, app package registries",
        "Compile-time and user-project build dependencies",
        "Vendoring / registry cache",
    );
    push(
        "distribution",
        "Distribution and auto-update",
        "Build & Ops",
        "external_saas",
        "dormant",
        "GitHub Releases + ghcr.io/dvorinka/runway",
        "Only used by install and update scripts; building from source removes it",
        "Build and load images locally",
    );
    push(
        "node-bootstrap",
        "get.docker.com bootstrap",
        "Build & Ops",
        "external_saas",
        "dormant",
        "scripts/node-install.sh",
        "Fetched only when enrolling a node without Docker",
        "Pre-install Docker on the node",
    );
    push(
        "ci",
        "CI and supply-chain checks",
        "Build & Ops",
        "external_saas",
        "dormant",
        CI_CHECKS_TARGET,
        "Repository CI only, never part of the runtime",
        "Run checks locally or on KERN",
    );

    let owned_count = items
        .iter()
        .filter(|i| i["control"] == "owned" && i["status"] != "dormant")
        .count();
    let self_hosted_third_party_count = items
        .iter()
        .filter(|i| {
            i["control"] == "self_hosted_third_party"
                && matches!(i["status"].as_str(), Some("active" | "overridden"))
        })
        .count();
    let external_active_count = items
        .iter()
        .filter(|i| {
            matches!(
                i["control"].as_str(),
                Some("external_saas" | "external_registry")
            ) && i["status"] == "active"
        })
        .count();
    let external_optional_off_count = items
        .iter()
        .filter(|i| {
            matches!(
                i["control"].as_str(),
                Some("external_saas" | "external_registry")
            ) && i["status"] == "dormant"
        })
        .count();
    let total = (owned_count + self_hosted_third_party_count + external_active_count).max(1);
    let self_sufficiency_pct = ((owned_count + self_hosted_third_party_count) * 100 / total) as u64;

    json!({
        "summary": {
            "self_sufficiency_pct": self_sufficiency_pct,
            "owned_count": owned_count,
            "self_hosted_third_party_count": self_hosted_third_party_count,
            "external_active_count": external_active_count,
            "external_optional_off_count": external_optional_off_count,
            "postgres_ms": postgres_ms,
            "postgres_version": postgres_version,
            "docker_ms": docker_ms,
            "docker_version": docker_version,
            "traefik_up": traefik_up,
            "runner_images_remaining": devpush_remaining,
            "total_runners": total_runners,
            "overrides_active": overridden
                + usize::from(static_web_overridden)
                + usize::from(fetch_custom)
                + usize::from(functions_custom),
        },
        "items": items,
    })
}

const CI_CHECKS_TARGET: &str = "GitHub Actions, KERN, Trivy, OSV, Gitleaks, HEXU";

fn parse_runner_overrides(raw: Option<String>) -> std::collections::HashMap<String, Value> {
    let parsed: Option<Value> = raw.and_then(|s| serde_json::from_str(&s).ok());
    parsed
        .as_ref()
        .and_then(|v| v.get("runners"))
        .and_then(|v| v.as_object())
        .map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
        .unwrap_or_default()
}

async fn read_runner_overrides(data_dir: &str) -> std::collections::HashMap<String, Value> {
    let raw =
        tokio::fs::read_to_string(std::path::Path::new(data_dir).join("runner-overrides.json"))
            .await
            .ok();
    parse_runner_overrides(raw)
}

fn docker_usage_payload(df: bollard::models::SystemDataUsageResponse) -> Value {
    let images = df.image_usage.unwrap_or_default();
    let containers = df.container_usage.unwrap_or_default();
    let volumes = df.volume_usage.unwrap_or_default();
    let caches = df.build_cache_usage.unwrap_or_default();
    json!({
        "available": true,
        "images": {
            "count": images.total_count.unwrap_or(0),
            "size": images.total_size.unwrap_or(0),
        },
        "containers": {
            "count": containers.total_count.unwrap_or(0),
            "size": containers.total_size.unwrap_or(0),
        },
        "volumes": {
            "count": volumes.total_count.unwrap_or(0),
            "size": volumes.total_size.unwrap_or(0),
        },
        "build_cache": {
            "count": caches.total_count.unwrap_or(0),
            "size": caches.total_size.unwrap_or(0),
        },
    })
}

fn docker_unavailable_payload(reason: &str) -> Value {
    json!({
        "available": false,
        "reason": reason,
        "images": { "count": 0, "size": 0 },
        "containers": { "count": 0, "size": 0 },
        "volumes": { "count": 0, "size": 0 },
        "build_cache": { "count": 0, "size": 0 },
    })
}

/// `GET /api/v1/admin/system` — docker disk-usage inventory for the
/// host node. Self-hosted ops surface: deployment images and build cache
/// accumulate; this is the only place that footprint is visible.
/// Docker being unreachable is an expected state, returned as a
/// structured 200 payload so status rail checks do not log 500s.
pub async fn system(user: AuthUser, State(state): State<AppState>) -> ApiResult<Response> {
    require_superadmin(&user)?;
    let Some(docker) = state.docker.as_ref() else {
        return Ok(Json(docker_unavailable_payload(
            "Docker is not reachable on this host",
        ))
        .into_response());
    };
    match docker.df(None).await {
        Ok(df) => Ok(Json(docker_usage_payload(df)).into_response()),
        Err(e) => {
            tracing::warn!(error = %e, "docker system df unavailable");
            Ok(Json(docker_unavailable_payload(
                "Docker is not reachable on this host",
            ))
            .into_response())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ci_dependency_copy_lists_current_checks_only() {
        assert_eq!(
            CI_CHECKS_TARGET,
            "GitHub Actions, KERN, Trivy, OSV, Gitleaks, HEXU"
        );
    }

    #[test]
    fn docker_unavailable_payload_is_friendly_and_structured() {
        let payload = docker_unavailable_payload("Docker is not reachable on this host");
        assert_eq!(payload["available"], json!(false));
        assert_eq!(
            payload["reason"],
            json!("Docker is not reachable on this host")
        );
        assert_eq!(payload["images"]["count"], json!(0));
        assert!(!payload.to_string().contains("internal server error"));
    }

    #[test]
    fn runner_overrides_parse_entries() {
        let map = parse_runner_overrides(Some(
            r#"{"runners":{"node-20":{"image":"registry.internal/node:20","enabled":true}}}"#
                .to_string(),
        ));
        assert_eq!(map["node-20"]["image"], "registry.internal/node:20");
        assert!(parse_runner_overrides(Some("not json".into())).is_empty());
        assert!(parse_runner_overrides(None).is_empty());
    }
}
