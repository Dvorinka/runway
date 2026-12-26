//! runway-api: axum HTTP layer.
//!
//! Serves the REST API, the React SPA (static files), SSE streams for
//! deployment status/logs, git provider webhooks, and the MCP endpoint.

pub mod api_surface;
pub mod auth;
pub mod error;
pub mod routes;
pub mod state;

use axum::extract::DefaultBodyLimit;
use axum::extract::State;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, Request};
use axum::middleware::Next;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde_json::json;
use tower_http::compression::predicate::{DefaultPredicate, NotForContentType, Predicate};
use tower_http::compression::CompressionLayer;

pub use state::AppState;

pub fn router(state: AppState) -> Router {
    let web_dir = std::path::PathBuf::from(&state.settings.web_dir);
    let audit_state = state.clone();
    Router::new()
        .route("/health", get(health))
        .route("/llms.txt", get(routes::api::llms_txt))
        .route("/llms-full.txt", get(routes::api::llms_full))
        .route("/docs.json", get(routes::api::docs_json))
        // Auth — email + password
        .route("/api/auth/login", post(routes::auth::login))
        .route("/api/auth/register", post(routes::auth::register))
        .route("/api/auth/logout", post(routes::auth::logout))
        .route("/api/auth/providers", get(routes::auth::providers))
        .route("/api/auth/email/login", post(routes::auth::email_login))
        .route("/api/auth/email/resend", post(routes::auth::email_resend))
        .route("/api/auth/email/verify", get(routes::auth::email_verify))
        .route(
            "/api/auth/me",
            get(routes::auth::me)
                .patch(routes::auth::update_me)
                .delete(routes::auth::delete_me),
        )
        .route("/api/auth/password", post(routes::auth::change_password))
        .route("/api/auth/totp/enroll", post(routes::auth::totp_enroll))
        .route("/api/auth/totp/verify", post(routes::auth::totp_verify))
        .route(
            "/api/auth/totp/challenge",
            post(routes::auth::totp_challenge),
        )
        .route("/api/auth/totp/disable", post(routes::auth::totp_disable))
        .route(
            "/api/auth/avatar",
            put(routes::avatars::put_user).delete(routes::avatars::delete_user),
        )
        .route("/api/avatars/{kind}/{id}", get(routes::avatars::get))
        // Dedicated OAuth sign-in (github/google)
        .route("/api/auth/oauth/{provider}", get(routes::oauth::authorize))
        .route(
            "/api/auth/oauth/{provider}/callback",
            get(routes::oauth::callback),
        )
        // OIDC / SSO
        .route("/api/auth/oidc", get(routes::oidc::authorize))
        .route("/api/auth/oidc/callback", get(routes::oidc::callback))
        .route("/api/auth/oidc/info", get(routes::oidc::info))
        // Admin — sign-up allowlist
        .route(
            "/api/v1/admin/allowlist",
            get(routes::admin::list_allowlist).post(routes::admin::add_allowlist_rule),
        )
        .route(
            "/api/v1/admin/allowlist/{id}",
            delete(routes::admin::delete_allowlist_rule),
        )
        .route(
            "/api/v1/admin/jobs",
            get(routes::admin::list_jobs).delete(routes::admin::prune_jobs),
        )
        .route(
            "/api/v1/admin/jobs/{id}/retry",
            post(routes::admin::retry_job),
        )
        .route("/api/v1/admin/system", get(routes::admin::system))
        .route(
            "/api/v1/admin/dependencies",
            get(routes::admin::dependencies),
        )
        // Admin — remote Docker nodes
        .route(
            "/api/v1/admin/nodes",
            get(routes::admin::list_nodes).post(routes::admin::create_node),
        )
        .route(
            "/api/v1/admin/nodes/{id}",
            delete(routes::admin::delete_node),
        )
        .route(
            "/api/v1/admin/nodes/{id}/health",
            post(routes::admin::check_node),
        )
        .route(
            "/api/v1/admin/nodes/{id}/approve",
            post(routes::admin::approve_node),
        )
        .route(
            "/api/v1/admin/nodes/{id}/tls",
            post(routes::admin::provision_node_tls).delete(routes::admin::clear_node_tls),
        )
        .route(
            "/api/v1/admin/nodes/tokens",
            get(routes::admin::list_node_tokens).post(routes::admin::create_node_token),
        )
        .route(
            "/api/v1/admin/nodes/tokens/{id}",
            axum::routing::delete(routes::admin::revoke_node_token),
        )
        // Token-gated node checkin — no session; the rnod_ token is the auth.
        .route("/api/v1/nodes/checkin", post(routes::admin::node_checkin))
        // The install script itself, version-locked with the binary.
        .route("/install-node.sh", get(node_install_script))
        // GitHub integration — webhook + app-manifest registration
        .route("/api/github/webhook", post(routes::github::webhook))
        // Deploy hooks — public token-gated trigger (Vercel parity)
        .route("/api/deploy-hook/{token}", post(routes::hooks::trigger))
        .route("/api/v1/github/app/status", get(routes::github::app_status))
        .route(
            "/api/v1/github/app/register",
            get(routes::github::app_register),
        )
        .route(
            "/api/v1/github/app/callback",
            get(routes::github::app_callback),
        )
        // Other git providers — connection CRUD + inbound webhooks
        .route(
            "/api/gitea/webhook",
            post(routes::git_providers::gitea_webhook),
        )
        .route(
            "/api/forgejo/webhook",
            post(routes::git_providers::forgejo_webhook),
        )
        .route(
            "/api/gitlab/webhook",
            post(routes::git_providers::gitlab_webhook),
        )
        .route(
            "/api/bitbucket/webhook",
            post(routes::git_providers::bitbucket_webhook),
        )
        .route(
            "/api/v1/git/{provider}/connect",
            post(routes::git_providers::connect),
        )
        .route(
            "/api/v1/git/{provider}/connections",
            get(routes::git_providers::list_connections),
        )
        .route(
            "/api/v1/git/{provider}/connections/{conn_id}",
            delete(routes::git_providers::delete_connection),
        )
        .route(
            "/api/v1/git/{provider}/connections/{conn_id}/repos",
            get(routes::git_providers::list_repos),
        )
        .route(
            "/api/v1/git/{provider}/connections/{conn_id}/branches/{*full}",
            get(routes::git_providers::list_branches),
        )
        .route(
            "/api/v1/github/installations",
            get(routes::github::installations),
        )
        .route(
            "/api/v1/github/installations/{id}/repos",
            get(routes::github::installation_repos),
        )
        // Projects
        .route(
            "/api/v1/projects",
            get(routes::projects::list).post(routes::projects::create),
        )
        .route(
            "/api/v1/projects/{id}",
            get(routes::projects::get)
                .patch(routes::projects::patch)
                .delete(routes::projects::delete),
        )
        .route(
            "/api/v1/projects/{id}/site-toolbar",
            get(routes::projects::site_toolbar),
        )
        .route(
            "/api/v1/site-toolbar/handshake",
            get(routes::toolbar::handshake),
        )
        .route(
            "/api/v1/projects/{id}/site-toolbar/authorize",
            get(routes::toolbar::authorize),
        )
        .route(
            "/api/v1/projects/{id}/site-toolbar/launch",
            get(routes::toolbar::launch),
        )
        .route(
            "/runway-toolbar-handshake.js",
            get(routes::toolbar::handshake_js),
        )
        .route(
            "/api/v1/projects/{id}/protection/bypass-secret",
            get(routes::projects::get_bypass_secret),
        )
        .route(
            "/api/v1/projects/{id}/protection/bypass-secret/rotate",
            post(routes::projects::rotate_bypass_secret),
        )
        .route(
            "/api/v1/projects/{id}/avatar",
            put(routes::avatars::put_project).delete(routes::avatars::delete_project),
        )
        .route(
            "/api/v1/projects/{id}/env",
            get(routes::projects::get_env)
                .put(routes::projects::put_env)
                .patch(routes::projects::patch_env),
        )
        .route("/api/v1/projects/{id}/usage", get(routes::projects::usage))
        .route(
            "/api/v1/projects/{id}/deploy-tokens",
            post(routes::projects::create_deploy_token),
        )
        .route(
            "/api/v1/projects/{id}/deploy-tokens/{token_id}",
            delete(routes::projects::delete_deploy_token),
        )
        .route(
            "/api/v1/projects/{id}/domains",
            get(routes::projects::list_domains).post(routes::projects::add_domain),
        )
        .route(
            "/api/v1/projects/{id}/domains/{domain_id}/verify",
            post(routes::projects::verify_domain),
        )
        .route(
            "/api/v1/projects/{id}/domains/{domain_id}/assign-cloudflare",
            post(routes::projects::assign_cloudflare_domain),
        )
        .route(
            "/api/v1/projects/{id}/domains/{domain_id}",
            delete(routes::projects::delete_domain),
        )
        // Deployments
        .route(
            "/api/v1/projects/{id}/deployments",
            get(routes::deployments::list).post(routes::deployments::create),
        )
        .route(
            "/api/v1/projects/{id}/environments/{env_id}/rollback",
            post(routes::deployments::rollback),
        )
        .route(
            "/api/v1/projects/{id}/webhooks",
            get(routes::projects::list_webhooks).post(routes::projects::create_webhook),
        )
        // Cron jobs + redirect rules
        .route(
            "/api/v1/projects/{id}/cron",
            get(routes::projects::list_cron).post(routes::projects::create_cron),
        )
        .route(
            "/api/v1/projects/{id}/cron/{job_id}",
            axum::routing::patch(routes::projects::patch_cron)
                .delete(routes::projects::delete_cron),
        )
        .route(
            "/api/v1/projects/{id}/redirects",
            get(routes::projects::list_redirects).post(routes::projects::create_redirect),
        )
        .route(
            "/api/v1/projects/{id}/redirects/{rid}",
            axum::routing::patch(routes::projects::patch_redirect)
                .delete(routes::projects::delete_redirect),
        )
        // Public status pages + README badge — opt-in per project.
        .route("/api/v1/status/{slug}", get(routes::status::status_page))
        .route(
            "/api/v1/status/{slug}/badge",
            get(routes::status::status_badge),
        )
        // Speed insights — beacon (public, host-routed) + aggregates.
        .route("/_runway-rum", post(routes::rum::beacon))
        // Runway site toolbar (same-origin on every project host).
        .route(
            "/_runway/toolbar/loader.js",
            get(routes::toolbar::loader_js),
        )
        .route(
            "/_runway/toolbar/toolbar.css",
            get(routes::toolbar::toolbar_css),
        )
        .route("/_runway/toolbar/state", get(routes::toolbar::state))
        .route("/_runway/toolbar/logs", get(routes::toolbar::logs))
        .route("/_runway/toolbar/exchange", post(routes::toolbar::exchange))
        .route("/_runway/toolbar/login", get(routes::toolbar::login))
        .route("/_runway/toolbar/callback", get(routes::toolbar::callback))
        .route("/_runway/toolbar/redeploy", post(routes::toolbar::redeploy))
        .route("/_runway/toolbar/rollback", post(routes::toolbar::rollback))
        .route(
            "/_runway/toolbar/reconcile",
            post(routes::toolbar::reconcile),
        )
        .route("/_runway/toolbar/logout", post(routes::toolbar::logout))
        // Managed service plane — same-origin data plane. The blob upload
        // streams raw bytes, so it opts out of the default 2MB body limit.
        .route("/_runway/config", get(routes::service::config))
        .route("/_runway/kv", get(routes::service::kv_list))
        .route(
            "/_runway/kv/{*key}",
            get(routes::service::kv_get)
                .put(routes::service::kv_put)
                .delete(routes::service::kv_delete),
        )
        .route(
            "/_runway/blob",
            axum::routing::put(routes::service::blob_upload).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/_runway/blob/{*key}",
            get(routes::service::blob_get)
                .put(routes::service::blob_upload_path)
                .delete(routes::service::blob_delete)
                .layer(DefaultBodyLimit::disable()),
        )
        .route("/api/v1/rum", post(routes::rum::beacon))
        .route(
            "/api/v1/projects/{id}/logs",
            get(routes::deployments::project_logs),
        )
        .route("/api/v1/projects/{id}/speed", get(routes::rum::speed))
        .route(
            "/api/v1/projects/{id}/analytics",
            get(routes::rum::analytics),
        )
        // Project export / import
        .route(
            "/api/v1/projects/{id}/export",
            get(routes::projects::export_project),
        )
        .route(
            "/api/v1/projects/{id}/import",
            post(routes::projects::import_project),
        )
        .route(
            "/api/v1/projects/{id}/webhooks/{webhook_id}",
            delete(routes::projects::delete_webhook),
        )
        // Managed service plane — project-scoped management surface (Bet 5).
        .route(
            "/api/v1/projects/{id}/services",
            get(routes::services::list_services),
        )
        .route(
            "/api/v1/projects/{id}/services/{kind}",
            post(routes::services::enable_service).delete(routes::services::disable_service),
        )
        .route(
            "/api/v1/projects/{id}/services/{kind}/rotate",
            post(routes::services::rotate_service_token),
        )
        .route(
            "/api/v1/projects/{id}/services/blob/objects",
            get(routes::services::list_blob_objects),
        )
        .route(
            "/api/v1/projects/{id}/services/blob/objects/{object_id}",
            delete(routes::services::delete_blob_object),
        )
        .route(
            "/api/v1/projects/{id}/services/kv/entries",
            get(routes::services::list_kv_entries),
        )
        // Teams + team webhooks
        .route(
            "/api/v1/teams",
            get(routes::teams::list).post(routes::teams::create),
        )
        .route(
            "/api/v1/teams/{id}",
            get(routes::teams::get)
                .patch(routes::teams::update)
                .delete(routes::teams::delete),
        )
        .route(
            "/api/v1/teams/{id}/avatar",
            put(routes::avatars::put_team).delete(routes::avatars::delete_team),
        )
        .route("/api/v1/teams/{id}/usage", get(routes::teams::usage))
        .route(
            "/api/v1/teams/{id}/kern",
            get(routes::teams::get_kern)
                .put(routes::teams::put_kern)
                .delete(routes::teams::delete_kern),
        )
        .route(
            "/api/v1/teams/{id}/members/{user_id}",
            axum::routing::patch(routes::teams::update_member).delete(routes::teams::remove_member),
        )
        .route(
            "/api/v1/teams/{id}/invites",
            get(routes::teams::list_invites).post(routes::teams::create_invite),
        )
        .route(
            "/api/v1/teams/{id}/invites/{invite_id}",
            delete(routes::teams::revoke_invite),
        )
        .route(
            "/api/v1/invites/{id}",
            axum::routing::get(routes::teams::invite_preview),
        )
        .route(
            "/api/v1/invites/{id}/accept",
            axum::routing::post(routes::teams::accept_invite),
        )
        .route(
            "/api/v1/teams/{id}/audit",
            get(routes::notifications::team_audit),
        )
        .route("/api/v1/audit", get(routes::notifications::list_audit))
        .route(
            "/api/v1/audit/export",
            get(routes::notifications::export_audit),
        )
        .route("/api/v1/notifications", get(routes::notifications::list))
        .route(
            "/api/v1/notifications/mark-read",
            axum::routing::post(routes::notifications::mark_read),
        )
        .route("/api/deploy", get(routes::notifications::deploy_button))
        .route(
            "/api/v1/projects/{id}/hooks",
            get(routes::hooks::list).post(routes::hooks::create),
        )
        .route(
            "/api/v1/projects/{id}/hooks/{hook_id}",
            delete(routes::hooks::delete),
        )
        // Team storage (Phase 5)
        .route(
            "/api/v1/teams/{id}/storage",
            get(routes::storage::list).post(routes::storage::create),
        )
        .route(
            "/api/v1/teams/{id}/storage/{storage_id}",
            get(routes::storage::get).delete(routes::storage::delete),
        )
        .route(
            "/api/v1/teams/{id}/storage/{storage_id}/reset",
            axum::routing::post(routes::storage::reset),
        )
        .route(
            "/api/v1/teams/{id}/storage/{storage_id}/link",
            axum::routing::post(routes::storage::link),
        )
        .route(
            "/api/v1/teams/{id}/storage/{storage_id}/link/{project_id}",
            delete(routes::storage::unlink),
        )
        .route(
            "/api/v1/teams/{id}/webhooks",
            get(routes::teams::list_webhooks).post(routes::teams::create_webhook),
        )
        .route(
            "/api/v1/teams/{id}/webhooks/{webhook_id}",
            delete(routes::teams::delete_webhook),
        )
        // Per-team Cloudflare connection + tunnel (Phase 3 remainder).
        .route(
            "/api/v1/teams/{id}/cloudflare",
            get(routes::cloudflare::status).delete(routes::cloudflare::disconnect),
        )
        .route(
            "/api/v1/teams/{id}/cloudflare/connect",
            axum::routing::post(routes::cloudflare::connect),
        )
        .route(
            "/api/v1/teams/{id}/cloudflare/zones",
            get(routes::cloudflare::zones),
        )
        // MCP (JSON-RPC 2.0 / Streamable HTTP) + OpenAPI
        .route(
            "/api/mcp",
            post(routes::mcp::rpc)
                .delete(routes::mcp::close_session)
                .layer(DefaultBodyLimit::max(
                    routes::mcp::MAX_MCP_REQUEST_BODY_BYTES,
                ))
                .layer(axum::middleware::from_fn(
                    routes::mcp::reject_oversized_body,
                )),
        )
        .route("/api/v1/openapi.json", get(routes::api::openapi))
        .route(
            "/api/v1/projects/{id}/events",
            get(routes::deployments::events),
        )
        .route(
            "/api/v1/events/tower",
            get(routes::deployments::tower_events),
        )
        .route(
            "/api/v1/projects/{id}/deployments/upload",
            post(routes::deployments::upload).layer(DefaultBodyLimit::disable()),
        )
        .route("/api/v1/deployments", get(routes::deployments::index))
        .route(
            "/api/v1/deployments/{id}",
            get(routes::deployments::get).patch(routes::deployments::patch),
        )
        .route(
            "/api/v1/deployments/{id}/manifest",
            get(routes::deployments::manifest),
        )
        .route(
            "/api/v1/deployments/{id}/preview",
            get(routes::deployments::preview),
        )
        .route(
            "/api/v1/deployments/{id}/cancel",
            post(routes::deployments::cancel),
        )
        .route(
            "/api/v1/deployments/{id}/skip",
            post(routes::deployments::skip),
        )
        .route(
            "/api/v1/deployments/{id}/redeploy",
            post(routes::deployments::redeploy),
        )
        .route(
            "/api/v1/deployments/{id}/promote",
            post(routes::deployments::promote),
        )
        .route(
            "/api/v1/deployments/{id}/diff",
            get(routes::deployments::promotion_diff),
        )
        .route(
            "/api/v1/deployments/{id}/logs",
            get(routes::deployments::logs),
        )
        .route(
            "/api/v1/deployments/{id}/logs/stream",
            get(routes::deployments::logs_stream),
        )
        .route(
            "/api/v1/deployments/{id}/stats",
            get(routes::deployments::stats),
        )
        .route(
            "/api/v1/deployments/{id}/metrics",
            get(routes::deployments::metrics),
        )
        .route(
            "/api/v1/deployments/{id}/og",
            get(routes::deployments::open_graph),
        )
        .route(
            "/api/v1/deployments/{id}/files",
            get(routes::deployments::files),
        )
        .route(
            "/api/v1/deployments/{id}/source",
            get(routes::deployments::source),
        )
        .route(
            "/api/v1/deployments/{id}/reconcile",
            post(routes::deployments::reconcile),
        )
        // API keys + deploy-token deploy
        .route(
            "/api/v1/keys",
            get(routes::api::list_keys).post(routes::api::create_key),
        )
        .route("/api/v1/keys/{id}", delete(routes::api::revoke_key))
        .route("/api/deploy", post(routes::api::api_deploy))
        // Unknown /api/* paths answer JSON, not the SPA shell.
        .route("/api/{*rest}", axum::routing::any(api_not_found))
        .with_state(state)
        // React SPA — static assets + client-side route fallback.
        .fallback_service(tower_http::services::ServeDir::new(&web_dir).fallback(
            tower_http::services::ServeFile::new(web_dir.join("index.html")),
        ))
        .layer(axum::middleware::from_fn_with_state(
            audit_state,
            audit_agent_writes,
        ))
        .layer(axum::middleware::from_fn(bump_revision_on_mutation))
        .layer(axum::middleware::from_fn(response_headers))
        .layer(CompressionLayer::new().compress_when(
            DefaultPredicate::new().and(NotForContentType::new("text/event-stream")),
        ))
}

/// Every successful write authenticated with an `ak_` API key leaves an
/// `agent.write` audit row carrying the key's id and name. MCP tool writes
/// carry their own tool-scoped row in `routes::mcp`.
async fn audit_agent_writes(
    State(state): State<AppState>,
    req: Request<axum::body::Body>,
    next: Next,
) -> axum::response::Response {
    let method = req.method().clone();
    let path = req.uri().path().to_owned();
    let raw_key = if !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS)
        && path.starts_with("/api/")
        && path != "/api/mcp"
    {
        req.headers()
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer ak_"))
            .map(|rest| format!("ak_{rest}"))
    } else {
        None
    };
    let res = next.run(req).await;
    if let Some(raw) = raw_key {
        if res.status().is_success() {
            let hash = runway_core::crypto::sha256_hex(&raw);
            let key: Option<(String, i64, String)> = sqlx::query_as(
                "SELECT id, user_id, name FROM api_key WHERE token = $1 AND status = 'active'",
            )
            .bind(&hash)
            .fetch_optional(&state.db)
            .await
            .unwrap_or(None);
            if let Some((key_id, user_id, key_name)) = key {
                let project_id = path
                    .strip_prefix("/api/v1/projects/")
                    .and_then(|rest| rest.split('/').next())
                    .filter(|id| !id.is_empty())
                    .map(str::to_string);
                let mut a = runway_core::audit::Audit::new("agent.write");
                a.user_id = Some(user_id);
                a.project_id = project_id;
                if let Some(pid) = &a.project_id {
                    a.team_id = sqlx::query_scalar::<_, String>(
                        "SELECT team_id FROM project WHERE id = $1",
                    )
                    .bind(pid)
                    .fetch_optional(&state.db)
                    .await
                    .unwrap_or(None);
                }
                a.resource_type = Some("api_key");
                a.resource_id = Some(key_id);
                a.detail = Some(format!(
                    "method={} path={} api_key_name={}",
                    method, path, key_name
                ));
                runway_core::audit::log(&state.db, a).await;
            }
        }
    }
    res
}

async fn api_not_found() -> impl axum::response::IntoResponse {
    (
        axum::http::StatusCode::NOT_FOUND,
        Json(json!({ "error": "not found" })),
    )
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "status": "ok", "service": "runway", "version": env!("CARGO_PKG_VERSION") }))
}

/// `GET /install-node.sh` — the fleet-enrollment installer, embedded so
/// the served copy always matches the binary's checkin contract.
async fn node_install_script() -> impl axum::response::IntoResponse {
    (
        [(axum::http::header::CONTENT_TYPE, "text/x-shellscript")],
        include_str!("../../../scripts/node-install.sh"),
    )
}

const STATIC_PUBLIC_PATHS: &[&str] = &[
    "/favicon.svg",
    "/theme-init.js",
    "/runway-mark.svg",
    "/runway-mark-white.svg",
    "/runway-logo.svg",
];

fn cache_control_for(
    path: &str,
    content_type: Option<&str>,
    is_success: bool,
) -> Option<&'static str> {
    if !is_success || path.starts_with("/api/") || path == "/health" {
        return None;
    }
    if path.starts_with("/assets/") {
        return Some("public, max-age=31536000, immutable");
    }
    if STATIC_PUBLIC_PATHS.contains(&path) {
        return Some("public, max-age=86400");
    }
    if content_type.is_some_and(|ct| ct.starts_with("text/html")) {
        return Some("no-cache");
    }
    None
}

/// Any non-GET API call may mutate state; bump the generation so private
/// ETag response caches revalidate immediately.
async fn bump_revision_on_mutation(
    req: Request<axum::body::Body>,
    next: Next,
) -> axum::response::Response {
    let mutates = !matches!(
        req.method(),
        &Method::GET | &Method::HEAD | &Method::OPTIONS
    );
    let res = next.run(req).await;
    if mutates {
        runway_core::events::bump_revision();
    }
    res
}

async fn response_headers(req: Request<axum::body::Body>, next: Next) -> axum::response::Response {
    let path = req.uri().path().to_owned();
    let mut res = security_headers(next.run(req).await).await;
    if !res.headers().contains_key(CACHE_CONTROL) {
        let ct = res
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        if let Some(cc) = cache_control_for(&path, ct.as_deref(), res.status().is_success()) {
            res.headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static(cc));
        }
    }
    res
}

#[derive(Clone)]
pub(crate) struct SiteToolbarPolicy(HeaderValue);

/// Baseline hardening headers on every response, API and SPA alike.
async fn security_headers(mut res: axum::response::Response) -> axum::response::Response {
    let toolbar = res.extensions_mut().remove::<SiteToolbarPolicy>();
    let h = res.headers_mut();
    if let Some(policy) = toolbar {
        h.insert("content-security-policy", policy.0);
    } else {
        h.insert(
            "content-security-policy",
            // cloudflareinsights: beacon injected by the Cloudflare proxy.
            // https:/http: on connect-src + frame-src: deployment previews
            // embed and probe arbitrary operator-controlled origins.
            // https:/http: on img-src: the fallback OG card renders metadata
            // image URLs captured by the preview probe (validated by
            // parseHttpUrl, no referrer); scripts remain blocked.
            // github.com on form-action: the App manifest flow POSTs to
            // github.com/settings/apps/new.
            HeaderValue::from_static(
                "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; \
         style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; \
         connect-src 'self' https: http:; font-src 'self'; object-src 'none'; \
         base-uri 'self'; form-action 'self' https://github.com; \
         frame-src 'self' https: http:; frame-ancestors 'none'",
            ),
        );
        h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    }
    h.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        "referrer-policy",
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::header::{ACCEPT_ENCODING, CONTENT_ENCODING};
    use axum::http::StatusCode;
    use axum::response::sse::{Event, KeepAlive, Sse};
    use axum::response::IntoResponse;
    use std::convert::Infallible;

    #[tokio::test]
    async fn dashboard_csp_allows_only_bounded_og_image_sources() {
        let dashboard = security_headers(axum::response::Html("Dashboard").into_response()).await;
        let policy = dashboard.headers()["content-security-policy"]
            .to_str()
            .unwrap();
        assert!(policy.contains("img-src 'self' data: https: http:;"));
        assert!(!policy.contains("img-src *"));
        assert!(!policy.contains("script-src 'self' 'unsafe-inline'"));
        assert!(policy.contains("object-src 'none'"));
    }

    #[tokio::test]
    async fn only_the_site_toolbar_has_a_frame_allowlist() {
        let dashboard = security_headers(axum::response::Html("Dashboard").into_response()).await;
        assert_eq!(dashboard.headers()["x-frame-options"], "DENY");
        assert!(dashboard.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("frame-ancestors 'none'"));

        let mut toolbar = axum::response::Html("Toolbar").into_response();
        let policy =
            HeaderValue::from_static("default-src 'none'; frame-ancestors https://site.test");
        toolbar
            .extensions_mut()
            .insert(SiteToolbarPolicy(policy.clone()));
        let toolbar = security_headers(toolbar).await;
        assert_eq!(toolbar.headers()["content-security-policy"], policy);
        assert!(!toolbar.headers().contains_key("x-frame-options"));
        assert_eq!(toolbar.headers()["x-content-type-options"], "nosniff");
    }

    #[test]
    fn cache_control_matches_asset_policy() {
        assert_eq!(
            cache_control_for(
                "/assets/index-1234.js",
                Some("application/javascript"),
                true
            ),
            Some("public, max-age=31536000, immutable")
        );
        assert_eq!(
            cache_control_for("/theme-init.js", Some("application/javascript"), true),
            Some("public, max-age=86400")
        );
        assert_eq!(
            cache_control_for("/projects", Some("text/html; charset=utf-8"), true),
            Some("no-cache")
        );
        assert_eq!(
            cache_control_for("/api/v1/projects", Some("application/json"), true),
            None
        );
        assert_eq!(
            cache_control_for("/assets/missing.js", Some("text/html"), false),
            None
        );
    }

    #[tokio::test]
    async fn compression_compresses_json_and_skips_sse() {
        let app = Router::new()
            .route(
                "/assets/app.js",
                get(|| async {
                    (
                        [(CONTENT_TYPE, "application/javascript")],
                        "console.log('runway-airfield-payload-repeating-bytes-for-compression');\n"
                            .repeat(4),
                    )
                }),
            )
            .route(
                "/api/v1/projects/p1/events",
                get(|| async {
                    let s = futures::stream::once(async {
                        Ok::<_, Infallible>(
                            Event::default().data("ping-payload-that-is-over-32-bytes-long"),
                        )
                    });
                    Sse::new(s).keep_alive(KeepAlive::default())
                }),
            )
            .layer(axum::middleware::from_fn(bump_revision_on_mutation))
            .layer(axum::middleware::from_fn(response_headers))
            .layer(CompressionLayer::new().compress_when(
                DefaultPredicate::new().and(NotForContentType::new("text/event-stream")),
            ));

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let res_js = client
            .get(format!("http://{addr}/assets/app.js"))
            .header(ACCEPT_ENCODING, "br, gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(res_js.status(), StatusCode::OK);
        assert_eq!(
            res_js
                .headers()
                .get(CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=31536000, immutable")
        );
        let enc = res_js
            .headers()
            .get(CONTENT_ENCODING)
            .and_then(|v| v.to_str().ok());
        assert!(matches!(enc, Some("br" | "gzip")), "got {enc:?}");

        let res_sse = client
            .get(format!("http://{addr}/api/v1/projects/p1/events"))
            .header(ACCEPT_ENCODING, "br, gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(res_sse.status(), StatusCode::OK);
        assert!(res_sse.headers().get(CONTENT_ENCODING).is_none());

        srv.abort();
    }
}
