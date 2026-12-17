//! MCP endpoint — JSON-RPC 2.0 over Streamable HTTP (`/api/mcp`).
//! Auth: `Authorization: Bearer ak_...` (same extractor as REST).
//! Supports `2025-06-18` / `2025-03-26` / `2024-11-05` negotiation, `Origin` checks,
//! `Mcp-Session-Id` lifecycle (`POST` initialize + `DELETE` teardown), and tool annotations.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::services::live_token_kinds;
use crate::state::AppState;

const PROTOCOL_VERSION: &str = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
const MCP_SESSION_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_MCP_SESSIONS: usize = 4096;
static HEADER_SESSION_ID: HeaderName = HeaderName::from_static("mcp-session-id");

#[derive(Clone, Copy)]
struct ToolHints {
    read_only: bool,
    destructive: bool,
    idempotent: bool,
}

const READ_ONLY: ToolHints = ToolHints {
    read_only: true,
    destructive: false,
    idempotent: true,
};
const MUTATE_IDEMPOTENT: ToolHints = ToolHints {
    read_only: false,
    destructive: false,
    idempotent: true,
};
const MUTATE_CREATE: ToolHints = ToolHints {
    read_only: false,
    destructive: false,
    idempotent: false,
};
const DESTRUCTIVE_OP: ToolHints = ToolHints {
    read_only: false,
    destructive: true,
    idempotent: false,
};
const DESTRUCTIVE_IDEMPOTENT: ToolHints = ToolHints {
    read_only: false,
    destructive: true,
    idempotent: true,
};

fn tool(name: &str, description: &str, schema: Value, hints: ToolHints) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": schema,
        "annotations": {
            "readOnlyHint": hints.read_only,
            "destructiveHint": hints.destructive,
            "idempotentHint": hints.idempotent,
            "openWorldHint": false,
        }
    })
}

fn tools() -> Value {
    json!([
        tool(
            "list_projects",
            "List all projects the API key can access",
            json!({"type": "object", "properties": {}}),
            READ_ONLY
        ),
        tool(
            "get_project",
            "Project details incl. config, environments, domains",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "list_deployments",
            "Recent deployments for a project",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "limit": {"type": "integer", "default": 20}}}),
            READ_ONLY
        ),
        tool(
            "get_deployment",
            "Inspect deployment status, runtime health, preview URL and current and previous environment targets",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "deployment_stats",
            "Live container resource snapshot (cpu %, memory, network, pids)",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "get_project_usage",
            "Usage metering for a project: deploy counts, build seconds, artifact/image/bandwidth bytes over N days",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "days": {"type": "integer", "default": 30}}}),
            READ_ONLY
        ),
        tool(
            "get_team_usage",
            "Usage rollup across all projects in a team: deploy counts, build seconds, artifact/image/bandwidth bytes over N days",
            json!({"type": "object", "required": ["team_id"],
                   "properties": {"team_id": {"type": "string"},
                                  "days": {"type": "integer", "default": 30}}}),
            READ_ONLY
        ),
        tool(
            "get_deployment_logs",
            "Tail of a deployment's build/runtime log",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"},
                                  "tail": {"type": "integer", "default": 200}}}),
            READ_ONLY
        ),
        tool(
            "list_domains",
            "Custom domains configured on a project",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "redeploy_deployment",
            "Create a new deployment reusing the same commit",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"}}}),
            MUTATE_CREATE
        ),
        tool(
            "deploy_project",
            "Trigger a new deployment on a project (latest commit, or the last uploaded archive for remote-less projects)",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "branch": {"type": "string"},
                                  "idempotency_key": {"type": "string",
                                     "description": "dedupe key — same key returns the existing deployment instead of queueing a duplicate"}}}),
            MUTATE_CREATE
        ),
        tool(
            "cancel_deployment",
            "Cancel a running deployment and stop its container",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "skip_deployment",
            "Skip a queued deployment so it never runs",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "rollback_environment",
            "Roll an environment back to its previous deployment",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "environment_id": {"type": "string", "default": "prod"}}}),
            DESTRUCTIVE_OP
        ),
        tool(
            "promote_deployment",
            "Point an environment's alias at a successful deployment",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"},
                                  "environment_id": {"type": "string", "default": "prod"}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "promotion_diff",
            "Preview what promoting a deployment would change. Env and config values are omitted. Does not promote.",
            json!({"type": "object", "required": ["deployment_id"],
                   "properties": {"deployment_id": {"type": "string"},
                                  "environment_id": {"type": "string", "default": "prod"}}}),
            READ_ONLY
        ),
        tool(
            "list_env",
            "List a project's env vars (values masked)",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "set_env",
            "Upsert or delete env vars: [{key, value?, environment?, delete?}]",
            json!({"type": "object", "required": ["project_id", "vars"],
                   "properties": {"project_id": {"type": "string"},
                                  "vars": {"type": "array"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "list_audit",
            "Audit log the caller may see. Instance admin sees every team. Team admins see their teams. Members see their own actions. Values of secrets are never included.",
            json!({"type": "object",
                   "properties": {"team_id": {"type": "string"},
                                  "action": {"type": "string"},
                                  "limit": {"type": "integer"},
                                  "before_id": {"type": "integer"},
                                  "before_at": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "export_audit",
            "Export every audit row the caller may see, unpaged up to the 10000-row bound. Same visibility rules as list_audit; has_more reports truncation.",
            json!({"type": "object",
                   "properties": {"team_id": {"type": "string"},
                                  "action": {"type": "string"},
                                  "limit": {"type": "integer"}}}),
            READ_ONLY
        ),
        tool(
            "list_cron_jobs",
            "List a project's scheduled deployment jobs",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "create_cron_job",
            "Schedule recurring deployments. schedule: 'every N minutes', 'every N hours', '*/N * * * *', or minutes. kind 'deploy' (default) or 'http' hits http_path with http_method.",
            json!({"type": "object", "required": ["project_id", "name", "schedule"],
                   "properties": {"project_id": {"type": "string"},
                                  "name": {"type": "string"},
                                  "schedule": {"type": "string"},
                                  "branch": {"type": "string"},
                                  "environment_id": {"type": "string"},
                                  "kind": {"type": "string", "enum": ["deploy","http"], "default": "deploy"},
                                  "http_path": {"type": "string"},
                                  "http_method": {"type": "string", "enum": ["GET","POST","PUT","PATCH","DELETE"]},
                                  "secret": {"type": "string", "description": "encrypted secret sent to http targets (shown once)"}}}),
            MUTATE_CREATE
        ),
        tool(
            "set_cron_job",
            "Enable or disable a scheduled deployment job",
            json!({"type": "object", "required": ["project_id", "job_id", "enabled"],
                   "properties": {"project_id": {"type": "string"},
                                  "job_id": {"type": "string"},
                                  "enabled": {"type": "boolean"}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "update_project_config",
            "Shallow-merge keys into a project's config (deployment_rules incl. preview policy, build/start/output settings). Pass a partial config object.",
            json!({"type": "object", "required": ["project_id", "config"],
                   "properties": {"project_id": {"type": "string"},
                                  "config": {"type": "object"}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "create_deploy_hook",
            "Mint a tokenized deploy-hook URL for the project (POST it to trigger a deploy without auth). Token returned once.",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "name": {"type": "string"},
                                  "branch": {"type": "string"}}}),
            MUTATE_CREATE
        ),
        tool(
            "delete_deploy_hook",
            "Revoke a deploy hook by id",
            json!({"type": "object", "required": ["project_id", "hook_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "hook_id": {"type": "string"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "delete_cron_job",
            "Remove a scheduled deployment job",
            json!({"type": "object", "required": ["project_id", "job_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "job_id": {"type": "string"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "add_domain",
            "Add a domain/hostname to a project. Starts pending; run verify_domain after DNS points at the instance.",
            json!({"type": "object", "required": ["project_id", "hostname"],
                   "properties": {"project_id": {"type": "string"},
                                  "hostname": {"type": "string"},
                                  "type": {"type": "string", "enum": ["route","301","302","307","308"]},
                                  "environment_id": {"type": "string"}}}),
            MUTATE_CREATE
        ),
        tool(
            "verify_domain",
            "Mark a project domain active (manual flow until DNS verification lands)",
            json!({"type": "object", "required": ["project_id", "domain_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "domain_id": {"type": "integer"}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "delete_domain",
            "Remove a domain from a project and rewrite routing. Cloudflare record cleanup is skipped — report shows the hostname for manual cleanup.",
            json!({"type": "object", "required": ["project_id", "domain_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "domain_id": {"type": "integer"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "list_storage",
            "List storage resources across the caller's teams (optionally scoped to team_id)",
            json!({"type": "object",
                   "properties": {"team_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "create_storage",
            "Provision managed storage and enqueue its provisioning job. type: database|volume|kv|queue; engine: sqlite|postgres|mongodb|redis (defaults per type).",
            json!({"type": "object", "required": ["team_id", "name", "type"],
                   "properties": {"team_id": {"type": "string"},
                                  "name": {"type": "string"},
                                  "type": {"type": "string", "enum": ["database","volume","kv","queue"]},
                                  "engine": {"type": "string"}}}),
            MUTATE_CREATE
        ),
        tool(
            "link_storage",
            "Link managed storage to a project (same team). Optional environment_ids scopes the link.",
            json!({"type": "object", "required": ["team_id", "storage_id", "project_id"],
                   "properties": {"team_id": {"type": "string"},
                                  "storage_id": {"type": "string"},
                                  "project_id": {"type": "string"},
                                  "environment_ids": {"type": "array", "items": {"type": "string"}}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "list_services",
            "Managed app primitives (blob + kv) on a project: status, usage, token kinds.",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            READ_ONLY
        ),
        tool(
            "rotate_service_token",
            "Rotate the rk_ / rkp_ token pair for a project's primitives. Secret returned once.",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"}}}),
            MUTATE_IDEMPOTENT
        ),
        tool(
            "list_blob_objects",
            "List blob objects on a project (moderation browser). Optional prefix + limit.",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "prefix": {"type": "string"},
                                  "limit": {"type": "integer", "default": 100}}}),
            READ_ONLY
        ),
        tool(
            "delete_blob_object",
            "Delete a blob object by id on a project.",
            json!({"type": "object", "required": ["project_id", "object_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "object_id": {"type": "string"}}}),
            DESTRUCTIVE_IDEMPOTENT
        ),
        tool(
            "kv_entries",
            "List kv entries on a project (browser). Optional prefix + limit.",
            json!({"type": "object", "required": ["project_id"],
                   "properties": {"project_id": {"type": "string"},
                                  "prefix": {"type": "string"},
                                  "limit": {"type": "integer", "default": 100}}}),
            READ_ONLY
        ),
    ])
}

fn validate_origin(headers: &HeaderMap) -> ApiResult<()> {
    let Some(raw_origin) = headers.get(axum::http::header::ORIGIN) else {
        return Ok(());
    };
    let origin = raw_origin
        .to_str()
        .map_err(|_| ApiError::forbidden("invalid Origin header"))?
        .trim();
    let rest = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))
        .ok_or_else(|| ApiError::forbidden("unsupported Origin scheme"))?;
    let authority = rest.split('/').next().unwrap_or("");
    let bare_host = strip_authority_port(authority);
    if matches!(
        bare_host.to_ascii_lowercase().as_str(),
        "localhost" | "127.0.0.1" | "::1"
    ) {
        return Ok(());
    }
    if let Some(host_hdr) = headers
        .get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
    {
        if authority.eq_ignore_ascii_case(host_hdr.trim()) {
            return Ok(());
        }
    }
    Err(ApiError::forbidden("Origin not allowed for MCP endpoint"))
}

fn strip_authority_port(authority: &str) -> &str {
    if let Some(rest) = authority.strip_prefix('[') {
        if let Some((host, _)) = rest.split_once(']') {
            return host;
        }
    }
    authority
        .rsplit_once(':')
        .map(|(h, _)| h)
        .unwrap_or(authority)
}

fn validate_protocol_header(headers: &HeaderMap) -> ApiResult<()> {
    let Some(raw) = headers.get("mcp-protocol-version") else {
        return Ok(());
    };
    let ver = raw
        .to_str()
        .map_err(|_| ApiError::bad_request("invalid MCP-Protocol-Version header"))?
        .trim();
    if SUPPORTED_PROTOCOL_VERSIONS.contains(&ver) {
        Ok(())
    } else {
        Err(ApiError::bad_request(format!(
            "unsupported MCP-Protocol-Version '{ver}'"
        )))
    }
}

fn negotiate_protocol_version(req: &Value) -> &'static str {
    let requested = req["params"]["protocolVersion"].as_str().unwrap_or("");
    SUPPORTED_PROTOCOL_VERSIONS
        .iter()
        .copied()
        .find(|&v| v == requested)
        .unwrap_or(PROTOCOL_VERSION)
}

fn prune_expired_sessions(sessions: &mut HashMap<String, (i64, Instant)>, now: Instant) {
    sessions.retain(|_, (_, seen)| now.saturating_duration_since(*seen) < MCP_SESSION_TTL);
}

fn mint_mcp_session(
    sessions: &Mutex<HashMap<String, (i64, Instant)>>,
    user_id: i64,
    now: Instant,
) -> String {
    let mut map = sessions.lock().unwrap_or_else(|p| p.into_inner());
    prune_expired_sessions(&mut map, now);
    if map.len() >= MAX_MCP_SESSIONS {
        if let Some(oldest_key) = map
            .iter()
            .min_by_key(|(_, (_, ts))| *ts)
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest_key);
        }
    }
    let sid = uuid::Uuid::new_v4().to_string();
    map.insert(sid.clone(), (user_id, now));
    sid
}

fn touch_mcp_session(
    sessions: &Mutex<HashMap<String, (i64, Instant)>>,
    sid: &str,
    user_id: i64,
    now: Instant,
) -> ApiResult<()> {
    let mut map = sessions.lock().unwrap_or_else(|p| p.into_inner());
    prune_expired_sessions(&mut map, now);
    match map.get_mut(sid) {
        None => Err(ApiError::not_found("mcp session")),
        Some((owner, seen)) if *owner == user_id => {
            *seen = now;
            Ok(())
        }
        Some(_) => Err(ApiError::forbidden("mcp session belongs to another user")),
    }
}

fn require_mcp_session(
    sessions: &Mutex<HashMap<String, (i64, Instant)>>,
    headers: &HeaderMap,
    user_id: i64,
    now: Instant,
) -> ApiResult<()> {
    let sid = headers
        .get(&HEADER_SESSION_ID)
        .ok_or_else(|| ApiError::bad_request("missing Mcp-Session-Id header"))?
        .to_str()
        .map_err(|_| ApiError::bad_request("invalid Mcp-Session-Id header"))?
        .trim();
    touch_mcp_session(sessions, sid, user_id, now)
}

fn delete_mcp_session(
    sessions: &Mutex<HashMap<String, (i64, Instant)>>,
    sid: &str,
    user_id: i64,
    now: Instant,
) -> ApiResult<()> {
    let mut map = sessions.lock().unwrap_or_else(|p| p.into_inner());
    prune_expired_sessions(&mut map, now);
    match map.get(sid) {
        None => Err(ApiError::not_found("mcp session")),
        Some((owner, _)) if *owner != user_id => {
            Err(ApiError::forbidden("mcp session belongs to another user"))
        }
        Some(_) => {
            map.remove(sid);
            Ok(())
        }
    }
}

fn ok(id: &Value, result: Value) -> Response {
    Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response()
}

fn rpc_err(id: &Value, code: i64, message: &str) -> Response {
    Json(json!({
        "jsonrpc": "2.0", "id": id,
        "error": { "code": code, "message": message }
    }))
    .into_response()
}

fn classify_rpc_message(method: &str, id: &Value) -> Result<bool, Box<Response>> {
    if method.starts_with("notifications/") {
        return Ok(true);
    }
    if id.is_null() {
        return Err(Box::new(
            (
                StatusCode::BAD_REQUEST,
                rpc_err(&Value::Null, -32600, "Invalid Request: missing request id"),
            )
                .into_response(),
        ));
    }
    Ok(false)
}

/// `POST /api/mcp` — Streamable HTTP JSON-RPC dispatcher.
pub async fn rpc(
    user: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<Value>,
) -> ApiResult<Response> {
    validate_origin(&headers)?;
    let method = req["method"].as_str().unwrap_or("");
    let id = &req["id"];
    if method != "initialize" {
        validate_protocol_header(&headers)?;
        require_mcp_session(&state.mcp_sessions, &headers, user.user.id, Instant::now())?;
    }
    match classify_rpc_message(method, id) {
        Ok(true) => return Ok(StatusCode::ACCEPTED.into_response()),
        Ok(false) => {}
        Err(resp) => return Ok(*resp),
    }

    match method {
        "initialize" => {
            let version = negotiate_protocol_version(&req);
            let sid = mint_mcp_session(&state.mcp_sessions, user.user.id, Instant::now());
            let mut resp = ok(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "runway", "version": env!("CARGO_PKG_VERSION") },
                }),
            );
            if let Ok(hv) = HeaderValue::from_str(&sid) {
                resp.headers_mut().insert(HEADER_SESSION_ID.clone(), hv);
            }
            Ok(resp)
        }
        "ping" => Ok(ok(id, json!({}))),
        "tools/list" => Ok(ok(id, json!({ "tools": tools() }))),
        "tools/call" => {
            let name = req["params"]["name"].as_str().unwrap_or("");
            let args = req["params"]["arguments"].clone();
            match call(&state, user.user.id, name, &args).await {
                Ok(result) => Ok(ok(
                    id,
                    json!({
                        "content": [{ "type": "text",
                                      "text": serde_json::to_string_pretty(&result).unwrap_or_default() }],
                        "isError": false,
                    }),
                )),
                Err(e) => Ok(ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": e.1 }],
                        "isError": true,
                    }),
                )),
            }
        }
        _ => Ok(rpc_err(id, -32601, &format!("method '{method}' not found"))),
    }
}

fn arg<'a>(args: &'a Value, key: &str) -> ApiResult<&'a str> {
    args[key]
        .as_str()
        .ok_or_else(|| ApiError::bad_request(format!("missing parameter '{key}'")))
}

async fn call(state: &AppState, user_id: i64, name: &str, args: &Value) -> ApiResult<Value> {
    match name {
        "list_projects" => {
            let projects: Vec<runway_core::models::Project> = sqlx::query_as(
                "SELECT p.* FROM project p
                 JOIN team_member tm ON tm.team_id = p.team_id
                 WHERE tm.user_id = $1 AND p.status != 'deleted'
                 ORDER BY p.created_at DESC",
            )
            .bind(user_id)
            .fetch_all(&state.db)
            .await?;
            Ok(json!(projects
                .iter()
                .map(|p| json!({
                    "id": p.id, "name": p.name, "slug": p.slug,
                    "repo": p.repo_full_name, "branch": p.repo_branch,
                    "config": p.config,
                }))
                .collect::<Vec<_>>()))
        }
        "get_project" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let domains: Vec<runway_core::models::Domain> =
                sqlx::query_as("SELECT * FROM domain WHERE project_id = $1 ORDER BY id")
                    .bind(&p.id)
                    .fetch_all(&state.db)
                    .await?;
            let primary = crate::routes::projects::primary_domains(state, &[p.id.as_str()]).await?;
            let primary_url =
                crate::routes::projects::project_primary_url(state, &p, primary.get(&p.id));
            Ok(json!({ "project": p, "domains": domains, "primary_url": primary_url }))
        }
        "list_deployments" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let limit = args["limit"].as_i64().unwrap_or(20).clamp(1, 100);
            let deps: Vec<runway_core::models::Deployment> = sqlx::query_as(
                "SELECT * FROM deployment WHERE project_id = $1
                 ORDER BY created_at DESC LIMIT $2",
            )
            .bind(&p.id)
            .bind(limit)
            .fetch_all(&state.db)
            .await?;
            Ok(json!(deps
                .iter()
                .map(|d| json!({
                    "id": d.id, "status": d.status, "conclusion": d.conclusion,
                    "branch": d.branch, "commit_sha": d.commit_sha,
                    "trigger": d.trigger, "created_at": d.created_at,
                    "url": d.url(p.slug.as_deref().unwrap_or(&p.id), &state.settings),
                }))
                .collect::<Vec<_>>()))
        }
        "get_deployment" => {
            let (d, p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            crate::routes::deployments::deployment_details(state, &d, &p).await
        }
        "deployment_stats" => {
            let (d, _p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let Some(cid) = d.container_id.clone() else {
                return Ok(json!({ "running": false }));
            };
            let docker = match d.remote_node_id.as_deref() {
                Some(nid) => {
                    match runway_core::docker::node_client(&state.db, nid, &state.crypto).await {
                        Some(c) => c,
                        None => return Ok(json!({ "running": false })),
                    }
                }
                None => match &state.docker {
                    Some(d) => d.clone(),
                    None => return Ok(json!({ "running": false })),
                },
            };
            match runway_core::docker::stats_snapshot(&docker, &cid).await {
                Some(s) => Ok(json!({
                    "running": true, "cpu_pct": s.cpu_pct,
                    "mem_used": s.mem_used, "mem_limit": s.mem_limit,
                    "net_rx": s.net_rx, "net_tx": s.net_tx, "pids": s.pids,
                })),
                None => Ok(json!({ "running": false })),
            }
        }
        "get_project_usage" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let days = args["days"].as_i64().unwrap_or(30);
            crate::routes::projects::project_usage(state, &p.id, days).await
        }
        "get_team_usage" => {
            let days = args["days"].as_i64().unwrap_or(30);
            crate::routes::teams::team_usage(state, user_id, arg(args, "team_id")?, days).await
        }
        "get_deployment_logs" => {
            let (d, _p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let tail = args["tail"].as_u64().unwrap_or(200).clamp(1, 5000) as usize;
            let lines = state.logs.tail(&d.id, tail).await.unwrap_or_default();
            Ok(json!({ "deployment_id": d.id, "lines": lines }))
        }
        "list_domains" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let domains: Vec<runway_core::models::Domain> =
                sqlx::query_as("SELECT * FROM domain WHERE project_id = $1 ORDER BY id")
                    .bind(&p.id)
                    .fetch_all(&state.db)
                    .await?;
            Ok(json!(domains))
        }
        "redeploy_deployment" => {
            let (d, p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let info = runway_core::deploy::CommitInfo {
                sha: d.commit_sha.clone(),
                message: d
                    .commit_meta
                    .get("message")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string(),
                author: d
                    .commit_meta
                    .get("author")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string(),
                timestamp: None,
            };
            let extra = d
                .config
                .get("source_archive")
                .cloned()
                .map(|a| json!({ "source_archive": a }));
            let new_dep = runway_core::deploy::create(
                &state.db,
                &state.bus,
                &state.crypto,
                &p,
                &d.branch,
                &info,
                "api",
                Some(user_id),
                extra,
            )
            .await?;
            Ok(json!({ "deployment_id": new_dep.id, "status": new_dep.status }))
        }
        "deploy_project" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let branch = args["branch"]
                .as_str()
                .filter(|b| !b.is_empty())
                .unwrap_or(if p.repo_branch.is_empty() {
                    "main"
                } else {
                    &p.repo_branch
                })
                .to_string();
            let has_remote = match p.repo_provider.as_str() {
                "github" | "github_enterprise" => p.github_installation_id.is_some(),
                "gitea" | "forgejo" => p.gitea_connection_id.is_some(),
                "gitlab" => p.gitlab_connection_id.is_some(),
                "bitbucket" => p.bitbucket_connection_id.is_some(),
                _ => false,
            };
            let mut replayed = false;
            let dep = if has_remote {
                let (d, r) = crate::routes::deployments::trigger_deployment(
                    state,
                    &p,
                    &branch,
                    "api",
                    Some(user_id),
                    args["idempotency_key"].as_str(),
                )
                .await?;
                replayed = r;
                d
            } else {
                let prev: Option<runway_core::models::Deployment> = sqlx::query_as(
                    "SELECT * FROM deployment WHERE project_id = $1 AND branch = $2 \
                     AND config->>'source_archive' IS NOT NULL \
                     ORDER BY created_at DESC LIMIT 1",
                )
                .bind(&p.id)
                .bind(&branch)
                .fetch_optional(&state.db)
                .await?;
                let Some(prev) = prev else {
                    return Err(ApiError::bad_request(
                        "project has no git remote — deploy via `runway deploy` first",
                    ));
                };
                crate::routes::deployments::redeploy_dep(state, user_id, &prev, &p).await?
            };
            Ok(
                json!({ "deployment_id": dep.id, "status": dep.status, "branch": dep.branch,
                       "idempotent_replay": replayed }),
            )
        }
        "cancel_deployment" => {
            let (d, _p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let docker = state
                .docker
                .as_ref()
                .ok_or_else(|| ApiError::bad_request("docker unavailable"))?;
            runway_core::deploy::cancel(&state.db, &state.bus, &state.settings, docker, &d)
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            Ok(json!({ "deployment_id": d.id, "conclusion": "canceled" }))
        }
        "skip_deployment" => {
            let (d, _p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            runway_core::deploy::skip(&state.db, &state.bus, &d)
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            Ok(json!({ "deployment_id": d.id, "conclusion": "skipped" }))
        }
        "rollback_environment" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let env = args["environment_id"].as_str().unwrap_or("prod");
            let alias =
                runway_core::deploy::rollback(&state.db, &state.bus, &state.settings, &p, env)
                    .await
                    .map_err(|e| ApiError::bad_request(e.to_string()))?;
            Ok(json!({ "environment_id": env, "deployment_id": alias.deployment_id }))
        }
        "promote_deployment" => {
            let (d, p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let env = args["environment_id"].as_str().unwrap_or("prod");
            let alias =
                runway_core::deploy::promote(&state.db, &state.bus, &state.settings, &p, env, &d)
                    .await
                    .map_err(|e| ApiError::bad_request(e.to_string()))?;
            Ok(json!({ "environment_id": env, "deployment_id": alias.deployment_id }))
        }
        "promotion_diff" => {
            let (d, p) = deployment_for(state, user_id, arg(args, "deployment_id")?).await?;
            let env = args["environment_id"].as_str().unwrap_or("prod");
            let diff = runway_core::promote_diff::preview(
                &state.db,
                &state.crypto,
                &state.settings,
                &p,
                &d,
                env,
            )
            .await?;
            Ok(serde_json::to_value(diff).map_err(ApiError::internal)?)
        }
        "list_env" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let vars = p
                .env_vars(&state.crypto)
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            Ok(json!(vars
                .iter()
                .map(|v| json!({
                    "key": v.key,
                    "value": if v.value.len() <= 4 { "****".into() }
                             else { format!("{}…{}", &v.value[..2], &v.value[v.value.len()-2..]) },
                    "environment": v.environment,
                }))
                .collect::<Vec<_>>()))
        }
        "set_env" => {
            let mut p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let items = args["vars"]
                .as_array()
                .ok_or_else(|| ApiError::bad_request("vars must be an array"))?;
            let mut vars = p
                .env_vars(&state.crypto)
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            for it in items {
                let key = it["key"].as_str().unwrap_or("");
                if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    return Err(ApiError::bad_request(format!("invalid env key '{key}'")));
                }
                let environment = it["environment"].as_str().map(str::to_string);
                if let Some(env) = &environment {
                    if p.environments()
                        .iter()
                        .all(|e| &e.slug != env && &e.id != env)
                    {
                        return Err(ApiError::bad_request(format!(
                            "unknown environment '{env}'"
                        )));
                    }
                }
                vars.retain(|v| !(v.key == key && v.environment == environment));
                if it["delete"].as_bool() != Some(true) {
                    let value = it["value"]
                        .as_str()
                        .ok_or_else(|| ApiError::bad_request("value required unless delete=true"))?
                        .to_string();
                    vars.push(runway_core::models::EnvVar {
                        key: key.to_string(),
                        value,
                        environment,
                    });
                }
            }
            p.set_env_vars(&state.crypto, &vars)
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            sqlx::query("UPDATE project SET env_vars = $1, updated_at = now() WHERE id = $2")
                .bind(&p.env_vars)
                .bind(&p.id)
                .execute(&state.db)
                .await?;
            Ok(json!({ "ok": true, "count": vars.len() }))
        }
        "update_project_config" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let patch = args["config"]
                .as_object()
                .ok_or_else(|| ApiError::bad_request("config must be an object"))?;
            let mut config = p.config.clone();
            let cfg = config.as_object_mut().expect("config is object");
            for (k, v) in patch {
                cfg.insert(k.clone(), v.clone());
            }
            sqlx::query("UPDATE project SET config = $1, updated_at = now() WHERE id = $2")
                .bind(&config)
                .bind(&p.id)
                .execute(&state.db)
                .await?;
            Ok(json!({ "ok": true, "config": config }))
        }
        "create_deploy_hook" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let name = args["name"].as_str().unwrap_or("default");
            let token = format!("dh_{}", runway_core::slugify::token_hex(16));
            let mut hooks = p
                .config
                .get("deploy_hooks")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if hooks.len() >= 20 {
                return Err(ApiError::bad_request("deploy hook limit reached (20)"));
            }
            hooks.push(json!({
                "id": runway_core::slugify::token_hex(8),
                "name": name,
                "token_hash": runway_core::crypto::sha256_hex(&token),
                "branch": args["branch"].as_str(),
                "created_at": chrono::Utc::now().to_rfc3339(),
            }));
            sqlx::query(
                "UPDATE project SET config = jsonb_set(config, '{deploy_hooks}', $1) WHERE id = $2",
            )
            .bind(json!(hooks))
            .bind(&p.id)
            .execute(&state.db)
            .await?;
            Ok(json!({
                "url": format!("{}://{}/api/deploy-hook/{}",
                    state.settings.url_scheme, state.settings.app_hostname, token),
            }))
        }
        "delete_deploy_hook" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let hook_id = arg(args, "hook_id")?;
            let hooks = p
                .config
                .get("deploy_hooks")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let kept: Vec<Value> = hooks
                .iter()
                .filter(|h| h["id"].as_str() != Some(hook_id))
                .cloned()
                .collect();
            if kept.len() == hooks.len() {
                return Err(ApiError::not_found("deploy hook"));
            }
            sqlx::query(
                "UPDATE project SET config = jsonb_set(config, '{deploy_hooks}', $1) WHERE id = $2",
            )
            .bind(json!(kept))
            .bind(&p.id)
            .execute(&state.db)
            .await?;
            Ok(json!({ "ok": true }))
        }
        "list_audit" => {
            let team = args["team_id"].as_str().filter(|s| !s.is_empty());
            let action = args["action"].as_str();
            let limit = args["limit"].as_i64();
            let before = args["before_id"].as_i64();
            let at = args["before_at"].as_str();
            let (entries, has_more) = crate::routes::notifications::visible_audit(
                state, user_id, team, action, limit, before, at,
            )
            .await?;
            Ok(json!({ "entries": entries, "has_more": has_more }))
        }
        "export_audit" => {
            let team = args["team_id"].as_str().filter(|s| !s.is_empty());
            let action = args["action"].as_str();
            let limit = args["limit"].as_i64();
            let (entries, has_more) = crate::routes::notifications::visible_audit_export(
                state, user_id, team, action, limit,
            )
            .await?;
            Ok(json!({ "entries": entries, "has_more": has_more }))
        }
        "list_cron_jobs" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let rows: Vec<crate::routes::projects::CronRow> = sqlx::query_as(
                "SELECT id, name, schedule, branch, environment_id, enabled,
                        last_run_at, next_run_at
                 FROM cron_job WHERE project_id = $1 ORDER BY created_at DESC",
            )
            .bind(&p.id)
            .fetch_all(&state.db)
            .await?;
            let jobs: Vec<Value> = rows
                .iter()
                .map(crate::routes::projects::cron_json)
                .collect();
            Ok(json!({ "cron_jobs": jobs }))
        }
        "create_cron_job" => {
            use crate::routes::projects::accessible_project_writer;
            let project_id = arg(args, "project_id")?.to_string();
            let project = accessible_project_writer(state, user_id, &project_id).await?;
            let name = args["name"].as_str().unwrap_or("").trim();
            let schedule = args["schedule"].as_str().unwrap_or("").trim();
            if name.is_empty() || schedule.is_empty() {
                return Err(ApiError::bad_request("name and schedule are required"));
            }
            let interval = runway_core::cron::parse_schedule(schedule);
            if interval == 0 {
                return Err(ApiError::bad_request(
                    "invalid schedule — use 'every N minutes', 'every N hours', '*/N * * * *', or minutes",
                ));
            }
            let branch = args["branch"].as_str().unwrap_or("main").to_string();
            let environment_id = args["environment_id"].as_str().map(str::to_string);
            let next_run = chrono::Utc::now() + chrono::Duration::minutes(interval as i64);
            let jid = runway_core::slugify::token_hex(16);
            let row: crate::routes::projects::CronRow = sqlx::query_as(
                "INSERT INTO cron_job (id, project_id, name, schedule, branch,
                                       environment_id, next_run_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7)
                 RETURNING id, name, schedule, branch, environment_id, enabled,
                           last_run_at, next_run_at",
            )
            .bind(&jid)
            .bind(&project.id)
            .bind(name)
            .bind(schedule)
            .bind(&branch)
            .bind(&environment_id)
            .bind(next_run)
            .fetch_one(&state.db)
            .await?;
            Ok(crate::routes::projects::cron_json(&row))
        }
        "set_cron_job" => {
            use crate::routes::projects::accessible_project_writer;
            let project_id = arg(args, "project_id")?.to_string();
            let project = accessible_project_writer(state, user_id, &project_id).await?;
            let Some(enabled) = args["enabled"].as_bool() else {
                return Err(ApiError::bad_request("enabled (boolean) is required"));
            };
            let job_id = arg(args, "job_id")?;
            let row: Option<crate::routes::projects::CronRow> = sqlx::query_as(
                "UPDATE cron_job SET enabled = $3,
                    next_run_at = CASE WHEN $3 AND (next_run_at IS NULL OR next_run_at < now())
                        THEN now() ELSE next_run_at END,
                    updated_at = now()
                 WHERE id = $1 AND project_id = $2
                 RETURNING id, name, schedule, branch, environment_id, enabled,
                           last_run_at, next_run_at",
            )
            .bind(job_id)
            .bind(&project.id)
            .bind(enabled)
            .fetch_optional(&state.db)
            .await?;
            row.map(|r| crate::routes::projects::cron_json(&r))
                .ok_or_else(|| ApiError::not_found("cron job"))
        }
        "delete_cron_job" => {
            use crate::routes::projects::accessible_project_writer;
            let project_id = arg(args, "project_id")?.to_string();
            let project = accessible_project_writer(state, user_id, &project_id).await?;
            let res = sqlx::query("DELETE FROM cron_job WHERE id = $1 AND project_id = $2")
                .bind(arg(args, "job_id")?)
                .bind(&project.id)
                .execute(&state.db)
                .await?;
            if res.rows_affected() == 0 {
                return Err(ApiError::not_found("cron job"));
            }
            Ok(json!({ "ok": true }))
        }
        "add_domain" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let hostname = arg(args, "hostname")?.trim().to_lowercase();
            if hostname.is_empty()
                || hostname.len() > 253
                || !hostname
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
            {
                return Err(ApiError::bad_request("invalid hostname"));
            }
            let ty = args["type"].as_str().unwrap_or("route");
            if !["route", "301", "302", "307", "308"].contains(&ty) {
                return Err(ApiError::bad_request("invalid domain type"));
            }
            let domain: runway_core::models::Domain = sqlx::query_as(
                "INSERT INTO domain (project_id, hostname, type, environment_id, status)
                 VALUES ($1,$2,$3,$4,'pending') RETURNING *",
            )
            .bind(&p.id)
            .bind(&hostname)
            .bind(ty)
            .bind(args["environment_id"].as_str())
            .fetch_one(&state.db)
            .await?;
            Ok(json!(domain))
        }
        "verify_domain" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let domain_id = args["domain_id"]
                .as_i64()
                .ok_or_else(|| ApiError::bad_request("domain_id must be an integer"))?;
            let res = sqlx::query(
                "UPDATE domain SET status = 'active', last_checked_at = now()
                 WHERE id = $1 AND project_id = $2",
            )
            .bind(domain_id)
            .bind(&p.id)
            .execute(&state.db)
            .await?;
            if res.rows_affected() == 0 {
                return Err(ApiError::not_found("domain"));
            }
            runway_core::traefik::update_project_config(&state.db, &p, &state.settings, &[])
                .await?;
            Ok(json!({ "ok": true }))
        }
        "delete_domain" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let domain_id = args["domain_id"]
                .as_i64()
                .ok_or_else(|| ApiError::bad_request("domain_id must be an integer"))?;
            let row: Option<(String,)> =
                sqlx::query_as("SELECT hostname FROM domain WHERE id = $1 AND project_id = $2")
                    .bind(domain_id)
                    .bind(&p.id)
                    .fetch_optional(&state.db)
                    .await?;
            let Some((hostname,)) = row else {
                return Err(ApiError::not_found("domain"));
            };
            sqlx::query("DELETE FROM domain WHERE id = $1 AND project_id = $2")
                .bind(domain_id)
                .bind(&p.id)
                .execute(&state.db)
                .await?;
            runway_core::traefik::update_project_config(&state.db, &p, &state.settings, &[])
                .await?;
            Ok(json!({ "ok": true, "hostname": hostname,
                       "note": "cloudflare record cleanup skipped — remove the DNS record manually" }))
        }
        "list_storage" => {
            let items: Vec<runway_core::models::Storage> = match args["team_id"].as_str() {
                Some(tid) => {
                    sqlx::query_as(
                        "SELECT s.* FROM storage s
                     JOIN team_member tm ON tm.team_id = s.team_id
                     WHERE tm.user_id = $1 AND s.team_id = $2",
                    )
                    .bind(user_id)
                    .bind(tid)
                    .fetch_all(&state.db)
                    .await?
                }
                None => {
                    sqlx::query_as(
                        "SELECT s.* FROM storage s
                     JOIN team_member tm ON tm.team_id = s.team_id
                     WHERE tm.user_id = $1",
                    )
                    .bind(user_id)
                    .fetch_all(&state.db)
                    .await?
                }
            };
            Ok(json!(items))
        }
        "create_storage" => {
            let team_id = arg(args, "team_id")?;
            let (tid, role) = crate::routes::cloudflare::team_role(state, user_id, team_id).await?;
            crate::routes::cloudflare::require_admin(&role)?;
            let name = arg(args, "name")?.trim();
            if name.is_empty()
                || name.len() > 100
                || !name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return Err(ApiError::bad_request("name must be 1-100 chars [a-z0-9-_]"));
            }
            let ty = arg(args, "type")?;
            let engine = args["engine"]
                .as_str()
                .unwrap_or(if ty == "kv" { "redis" } else { "sqlite" })
                .to_string();
            let ok_engine = match ty {
                "database" => matches!(engine.as_str(), "sqlite" | "postgres" | "mongodb"),
                "kv" => engine == "redis",
                _ => true,
            };
            if !ok_engine {
                return Err(ApiError::bad_request("unsupported engine for type"));
            }
            let id = runway_core::slugify::token_hex(16);
            let res = sqlx::query(
                "INSERT INTO storage (id, name, type, status, config, team_id, created_by_user_id)
                 VALUES ($1,$2,$3,'pending',$4,$5,$6)",
            )
            .bind(&id)
            .bind(name)
            .bind(ty)
            .bind(json!({ "engine": engine }))
            .bind(&tid)
            .bind(user_id)
            .execute(&state.db)
            .await;
            if let Err(e) = res {
                if e.to_string().contains("ix_storage_team_name_lower")
                    || e.to_string().contains("storage_team_id_name_key")
                {
                    return Err(ApiError::bad_request("storage name already exists"));
                }
                return Err(e.into());
            }
            runway_core::deploy::enqueue(
                &state.db,
                "provision_storage",
                json!({ "storage_id": id }),
                0,
            )
            .await?;
            Ok(json!({ "storage_id": id, "status": "pending", "engine": engine }))
        }
        "link_storage" => {
            let team_id = arg(args, "team_id")?;
            let (tid, role) = crate::routes::cloudflare::team_role(state, user_id, team_id).await?;
            crate::routes::cloudflare::require_admin(&role)?;
            let storage_id = arg(args, "storage_id")?;
            let exists: Option<(String,)> =
                sqlx::query_as("SELECT id FROM storage WHERE id = $1 AND team_id = $2")
                    .bind(storage_id)
                    .bind(&tid)
                    .fetch_optional(&state.db)
                    .await?;
            if exists.is_none() {
                return Err(ApiError::not_found("storage"));
            }
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            if p.team_id != tid {
                return Err(ApiError::bad_request("project belongs to another team"));
            }
            let env_ids = args["environment_ids"].as_array().map(|v| json!(v));
            sqlx::query(
                "INSERT INTO storage_project (id, storage_id, project_id, environment_ids)
                 VALUES ($1,$2,$3,$4)
                 ON CONFLICT (storage_id, project_id) DO UPDATE SET
                   environment_ids = EXCLUDED.environment_ids, updated_at = now()",
            )
            .bind(runway_core::slugify::token_hex(16))
            .bind(storage_id)
            .bind(&p.id)
            .bind(&env_ids)
            .execute(&state.db)
            .await?;
            Ok(json!({ "ok": true }))
        }
        "list_services" => {
            let p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let rows: Vec<runway_core::models::Storage> = sqlx::query_as(
                "SELECT s.* FROM storage_project sp
                 JOIN storage s ON s.id = sp.storage_id
                 WHERE sp.project_id = $1 AND s.type IN ('blob', 'kv')
                 ORDER BY s.created_at",
            )
            .bind(&p.id)
            .fetch_all(&state.db)
            .await?;
            let mut services = Vec::new();
            for storage in rows {
                let kind = storage.r#type.as_str();
                let (usage, token_kinds) = match kind {
                    "kv" => {
                        let (keys, bytes): (i64, i64) = sqlx::query_as(
                            "SELECT count(*)::bigint, COALESCE(sum(octet_length(value)),0)::bigint
                             FROM kv_entry WHERE project_id = $1",
                        )
                        .bind(&p.id)
                        .fetch_one(&state.db)
                        .await?;
                        (
                            json!({ "keys": keys, "bytes": bytes }),
                            live_token_kinds(state, &p.id).await,
                        )
                    }
                    "blob" => {
                        let (objects, bytes): (i64, i64) = sqlx::query_as(
                            "SELECT count(*)::bigint, COALESCE(sum(size),0)::bigint
                             FROM blob_object WHERE project_id = $1",
                        )
                        .bind(&p.id)
                        .fetch_one(&state.db)
                        .await?;
                        (
                            json!({ "objects": objects, "bytes": bytes }),
                            live_token_kinds(state, &p.id).await,
                        )
                    }
                    _ => (json!({}), Vec::new()),
                };
                services.push(json!({
                    "kind": kind,
                    "status": storage.status,
                    "managed": storage.config.get("managed").and_then(|v| v.as_bool()).unwrap_or(false),
                    "usage": usage,
                    "tokens": token_kinds,
                }));
            }
            Ok(json!({ "services": services }))
        }
        "rotate_service_token" => {
            let _p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let material = runway_core::service::rotate_pair(
                &state.db,
                &state.crypto,
                arg(args, "project_id")?,
            )
            .await
            .map_err(ApiError::from)?;
            Ok(json!({ "ok": true, "secret": material.secret }))
        }
        "list_blob_objects" => {
            let _p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let pid = arg(args, "project_id")?;
            let prefix = args["prefix"].as_str().unwrap_or("");
            let limit = args["limit"].as_i64().unwrap_or(100).clamp(1, 500);
            let rows: Vec<runway_core::models::BlobObject> = if !prefix.is_empty() {
                sqlx::query_as(
                    "SELECT * FROM blob_object WHERE project_id = $1 AND key LIKE $2
                     ORDER BY created_at DESC LIMIT $3",
                )
                .bind(pid)
                .bind(format!("{prefix}%"))
                .bind(limit)
                .fetch_all(&state.db)
                .await
            } else {
                sqlx::query_as(
                    "SELECT * FROM blob_object WHERE project_id = $1
                     ORDER BY created_at DESC LIMIT $2",
                )
                .bind(pid)
                .bind(limit)
                .fetch_all(&state.db)
                .await
            }?;
            Ok(json!({
                "objects": rows
                    .iter()
                    .map(|o| json!({
                        "id": o.id, "key": o.key, "name": o.name, "content_type": o.content_type,
                        "size": o.size, "created_at": o.created_at,
                    }))
                    .collect::<Vec<_>>(),
                "count": rows.len(),
            }))
        }
        "delete_blob_object" => {
            let _p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let object_id = arg(args, "object_id")?;
            sqlx::query("DELETE FROM blob_object WHERE id = $1")
                .bind(object_id)
                .execute(&state.db)
                .await?;
            Ok(json!({ "ok": true }))
        }
        "kv_entries" => {
            let _p = project_for(state, user_id, arg(args, "project_id")?).await?;
            let pid = arg(args, "project_id")?;
            let prefix = args["prefix"].as_str().unwrap_or("");
            let limit = args["limit"].as_i64().unwrap_or(100).clamp(1, 500);
            let rows: Vec<(String, i64, String, chrono::DateTime<chrono::Utc>)> =
                if !prefix.is_empty() {
                    sqlx::query_as(
                    "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
                     WHERE project_id = $1 AND key LIKE $2 ORDER BY key LIMIT $3",
                )
                .bind(pid)
                .bind(format!("{prefix}%"))
                .bind(limit)
                .fetch_all(&state.db)
                .await
                } else {
                    sqlx::query_as(
                    "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
                     WHERE project_id = $1 ORDER BY key LIMIT $2",
                )
                .bind(pid)
                .bind(limit)
                .fetch_all(&state.db)
                .await
                }?;
            let count = rows.len();
            Ok(json!({
                "entries": rows
                    .into_iter()
                    .map(|(key, size, content_type, updated_at)| {
                        json!({ "key": key, "size": size, "contentType": content_type, "updatedAt": updated_at })
                    })
                    .collect::<Vec<_>>(),
                "count": count,
            }))
        }
        _ => Err(ApiError::bad_request(format!("unknown tool '{name}'"))),
    }
}

async fn project_for(
    state: &AppState,
    user_id: i64,
    id: &str,
) -> ApiResult<runway_core::models::Project> {
    let p: Option<runway_core::models::Project> = sqlx::query_as(
        "SELECT p.* FROM project p
         JOIN team_member tm ON tm.team_id = p.team_id
         WHERE tm.user_id = $1 AND p.id = $2 AND p.status != 'deleted'",
    )
    .bind(user_id)
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    p.ok_or_else(|| ApiError::not_found("project"))
}

async fn deployment_for(
    state: &AppState,
    user_id: i64,
    id: &str,
) -> ApiResult<(
    runway_core::models::Deployment,
    runway_core::models::Project,
)> {
    let d = runway_core::deploy::get(&state.db, id)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let p = project_for(state, user_id, &d.project_id).await?;
    Ok((d, p))
}

/// `DELETE /api/mcp` — tear down an active Streamable HTTP MCP session.
pub async fn close_session(
    user: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    validate_origin(&headers)?;
    let sid = headers
        .get(&HEADER_SESSION_ID)
        .ok_or_else(|| ApiError::bad_request("missing Mcp-Session-Id header"))?
        .to_str()
        .map_err(|_| ApiError::bad_request("invalid Mcp-Session-Id header"))?
        .trim();
    delete_mcp_session(&state.mcp_sessions, sid, user.user.id, Instant::now())?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::header::{HOST, ORIGIN};

    #[test]
    fn negotiates_supported_protocol_versions_with_modern_default() {
        assert_eq!(
            negotiate_protocol_version(&json!({"params": {"protocolVersion": "2024-11-05"}})),
            "2024-11-05"
        );
        assert_eq!(
            negotiate_protocol_version(&json!({"params": {"protocolVersion": "2025-03-26"}})),
            "2025-03-26"
        );
        assert_eq!(
            negotiate_protocol_version(&json!({"params": {"protocolVersion": "2025-06-18"}})),
            "2025-06-18"
        );
        assert_eq!(
            negotiate_protocol_version(&json!({"params": {"protocolVersion": "1999-01-01"}})),
            "2025-06-18"
        );
    }

    #[test]
    fn validates_protocol_version_header() {
        let mut hdrs = HeaderMap::new();
        assert!(validate_protocol_header(&hdrs).is_ok());

        hdrs.insert(
            "mcp-protocol-version",
            HeaderValue::from_static("2025-06-18"),
        );
        assert!(validate_protocol_header(&hdrs).is_ok());

        hdrs.insert(
            "mcp-protocol-version",
            HeaderValue::from_static("2024-11-05"),
        );
        assert!(validate_protocol_header(&hdrs).is_ok());

        hdrs.insert(
            "mcp-protocol-version",
            HeaderValue::from_static("9999-00-00"),
        );
        assert_eq!(
            validate_protocol_header(&hdrs).unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
    }

    #[test]
    fn validates_origin_against_localhost_and_host() {
        let empty = HeaderMap::new();
        assert!(validate_origin(&empty).is_ok());

        let mut local = HeaderMap::new();
        local.insert(ORIGIN, HeaderValue::from_static("http://localhost:3000"));
        assert!(validate_origin(&local).is_ok());

        let mut same = HeaderMap::new();
        same.insert(HOST, HeaderValue::from_static("deploy.example.com"));
        same.insert(
            ORIGIN,
            HeaderValue::from_static("https://deploy.example.com"),
        );
        assert!(validate_origin(&same).is_ok());

        let mut evil = HeaderMap::new();
        evil.insert(HOST, HeaderValue::from_static("deploy.example.com"));
        evil.insert(ORIGIN, HeaderValue::from_static("https://evil.example.net"));
        assert_eq!(validate_origin(&evil).unwrap_err().0, StatusCode::FORBIDDEN);
    }

    #[test]
    fn session_lifecycle_enforces_ownership_ttl_and_delete() {
        let store = Mutex::new(HashMap::new());
        let t0 = Instant::now();
        let sid = mint_mcp_session(&store, 7, t0);

        assert!(touch_mcp_session(&store, &sid, 7, t0 + Duration::from_secs(60)).is_ok());
        assert_eq!(
            touch_mcp_session(&store, &sid, 99, t0 + Duration::from_secs(60))
                .unwrap_err()
                .0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            delete_mcp_session(&store, &sid, 99, t0 + Duration::from_secs(60))
                .unwrap_err()
                .0,
            StatusCode::FORBIDDEN
        );
        assert!(delete_mcp_session(&store, &sid, 7, t0 + Duration::from_secs(60)).is_ok());
        assert_eq!(
            touch_mcp_session(&store, &sid, 7, t0 + Duration::from_secs(61))
                .unwrap_err()
                .0,
            StatusCode::NOT_FOUND
        );

        let sid2 = mint_mcp_session(&store, 7, t0);
        assert_eq!(
            touch_mcp_session(
                &store,
                &sid2,
                7,
                t0 + MCP_SESSION_TTL + Duration::from_secs(1)
            )
            .unwrap_err()
            .0,
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn non_initialize_requests_require_session_id() {
        let store = Mutex::new(HashMap::new());
        let t0 = Instant::now();
        let sid = mint_mcp_session(&store, 7, t0);

        let missing = HeaderMap::new();
        assert_eq!(
            require_mcp_session(&store, &missing, 7, t0).unwrap_err().0,
            StatusCode::BAD_REQUEST
        );

        let mut present = HeaderMap::new();
        present.insert(&HEADER_SESSION_ID, HeaderValue::from_str(&sid).unwrap());
        assert!(require_mcp_session(&store, &present, 7, t0).is_ok());
    }

    #[test]
    fn all_tools_have_complete_annotations() {
        let list = tools();
        let arr = list.as_array().expect("tools array");
        assert_eq!(arr.len(), 38);
        let mut destructive = 0;
        let mut read_only = 0;
        for entry in arr {
            let name = entry["name"].as_str().expect("tool name");
            let ann = &entry["annotations"];
            assert!(
                ann["readOnlyHint"].is_boolean(),
                "{name} missing readOnlyHint"
            );
            assert!(
                ann["destructiveHint"].is_boolean(),
                "{name} missing destructiveHint"
            );
            assert!(
                ann["idempotentHint"].is_boolean(),
                "{name} missing idempotentHint"
            );
            assert_eq!(ann["openWorldHint"], json!(false), "{name} openWorldHint");
            if ann["readOnlyHint"] == json!(true) {
                read_only += 1;
                assert_eq!(
                    ann["destructiveHint"],
                    json!(false),
                    "{name} readOnly cannot be destructive"
                );
            }
            if ann["destructiveHint"] == json!(true) {
                destructive += 1;
            }
        }
        assert!(read_only >= 10 && destructive >= 5);
    }

    #[test]
    fn rejects_null_id_for_non_notifications() {
        assert!(classify_rpc_message("notifications/initialized", &Value::Null).unwrap());
        assert!(!classify_rpc_message("ping", &json!(1)).unwrap());
        let resp = classify_rpc_message("tools/list", &Value::Null).unwrap_err();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    }
}
