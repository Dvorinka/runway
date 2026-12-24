//! Same-origin Runway site toolbar (`/_runway/toolbar/*`) and cross-domain
//! dashboard auth handoff (`/api/v1/site-toolbar/handshake`,
//! `/api/v1/projects/{id}/site-toolbar/{authorize,launch}`).
//!
//! Security model:
//! - Anonymous visitors receive `200 { authenticated: false }` with zero
//!   project metadata and zero 401 console noise.
//! - Toolbar sessions use a dedicated `runway:toolbar` JWT audience scoped
//!   to `(user_id, project_id, host)` stored in an HttpOnly `SameSite=Lax`
//!   cookie restricted to `Path=/_runway/toolbar`.
//! - Cross-domain activation uses a 30s `runway:toolbar-code` JWT minted
//!   on the dashboard host and exchanged on the site host.
//! - Mutating toolbar endpoints require `X-Runway-Toolbar: 1` and an
//!   `Origin` header matching the request `Host`.

use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, ORIGIN};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::Json;
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::deploy;
use runway_core::models::{Deployment, Project, User};

use crate::auth::{
    decode_toolbar_code, decode_toolbar_session, mint_toolbar_code, mint_toolbar_session,
    session_user_id, user_by_id, AuthUser,
};
use crate::error::{ApiError, ApiResult};
use crate::routes::host::{host_allowed_for_project, request_host, resolve_host};
use crate::routes::projects::{accessible_project, primary_domains, project_primary_url};
use crate::state::AppState;

const TB_COOKIE: &str = "__runway_tb";
const TB_MAX_AGE: u64 = 7 * 24 * 3600;

fn valid_origin_str(raw: &str, expected_scheme: &str) -> Option<(reqwest::Url, String)> {
    let url = reqwest::Url::parse(raw).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    if !host
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
    {
        return None;
    }
    if url.scheme() != expected_scheme
        || !matches!(url.scheme(), "http" | "https")
        || url.origin().ascii_serialization() != raw
    {
        return None;
    }
    Some((url, host))
}

fn sanitize_next(raw: Option<&str>) -> String {
    let s = raw.unwrap_or("/").trim();
    if s.starts_with('/') && !s.starts_with("//") && !s.starts_with("/\\") && s.len() <= 1024 {
        s.to_string()
    } else {
        "/".to_string()
    }
}

fn encode_param(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn same_site_host(site_host: &str, app_host: &str) -> bool {
    if site_host == app_host {
        return true;
    }
    let s_parts: Vec<&str> = site_host.split('.').collect();
    let a_parts: Vec<&str> = app_host.split('.').collect();
    if s_parts.len() >= 2 && a_parts.len() >= 2 {
        return s_parts[s_parts.len() - 2..] == a_parts[a_parts.len() - 2..];
    }
    false
}

fn request_origin(state: &AppState, headers: &HeaderMap) -> String {
    let raw_host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    format!("{}://{raw_host}", state.settings.url_scheme)
}

fn check_csrf(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let marker = headers
        .get("x-runway-toolbar")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if marker != "1" {
        return Err(ApiError::forbidden("missing toolbar request header"));
    }
    let origin = headers
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let expected = request_origin(state, headers);
    let host_only = format!("{}://{}", state.settings.url_scheme, request_host(headers));
    if origin != expected && origin != host_only {
        return Err(ApiError::forbidden("cross-origin toolbar request rejected"));
    }
    Ok(())
}

fn tb_cookie(state: &AppState, token: String, max_age: i64) -> Cookie<'static> {
    Cookie::build((TB_COOKIE, token))
        .path("/_runway/toolbar")
        .http_only(true)
        .secure(state.settings.url_scheme == "https")
        .same_site(SameSite::Lax)
        .max_age(time::Duration::seconds(max_age))
        .build()
}

fn read_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .filter_map(|p| p.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.to_string())
}

async fn session_user_from_headers(state: &AppState, headers: &HeaderMap) -> Option<User> {
    let raw = read_cookie(headers, &state.settings.session_cookie)?;
    let uid = session_user_id(&state.settings.secret_key, &raw)?;
    let user = user_by_id(state, uid).await.ok()?;
    // Respect password-change revocation timestamp if set.
    let mut validation = jsonwebtoken::Validation::default();
    validation.set_audience(&["runway:auth"]);
    let key = jsonwebtoken::DecodingKey::from_secret(state.settings.secret_key.as_bytes()).ok()?;
    let claims = jsonwebtoken::decode::<crate::auth::SessionClaims>(&raw, &key, &validation)
        .ok()?
        .claims;
    if let Some(cutoff) = user.tokens_invalid_before {
        if (claims.iat as i64) < cutoff.timestamp() {
            return None;
        }
    }
    Some(user)
}

async fn toolbar_user(
    state: &AppState,
    headers: &HeaderMap,
    project: &Project,
    host: &str,
) -> Option<(User, String)> {
    let raw = read_cookie(headers, TB_COOKIE)?;
    let claims = decode_toolbar_session(&state.settings.secret_key, &raw)?;
    if claims.pid != project.id || claims.host != host {
        return None;
    }
    let user = user_by_id(state, claims.sub).await.ok()?;
    if let Some(cutoff) = user.tokens_invalid_before {
        if (claims.iat as i64) < cutoff.timestamp() {
            return None;
        }
    }
    let role: Option<String> =
        sqlx::query_scalar("SELECT role FROM team_member WHERE team_id = $1 AND user_id = $2")
            .bind(&project.team_id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await
            .ok()
            .flatten();
    role.map(|r| (user, r))
}

fn dashboard_url(state: &AppState) -> String {
    runway_core::traefik::dashboard_origin(&state.settings)
}

fn toolbar_enabled(project: &Project) -> bool {
    project
        .config
        .get("site_toolbar")
        .and_then(|v| v.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// `GET /_runway/toolbar/loader.js`
pub async fn loader_js() -> Response {
    (
        [
            (CONTENT_TYPE, "application/javascript; charset=utf-8"),
            (CACHE_CONTROL, "public, max-age=300"),
        ],
        include_str!("../assets/toolbar.js"),
    )
        .into_response()
}

/// `GET /_runway/toolbar/toolbar.css`
pub async fn toolbar_css() -> Response {
    (
        [
            (CONTENT_TYPE, "text/css; charset=utf-8"),
            (CACHE_CONTROL, "public, max-age=300"),
        ],
        include_str!("../assets/toolbar.css"),
    )
        .into_response()
}

/// `GET /runway-toolbar-handshake.js` — external script for the dashboard
/// handshake iframe (keeps `script-src 'self'` with zero inline scripts).
pub async fn handshake_js() -> Response {
    (
        [
            (CONTENT_TYPE, "application/javascript; charset=utf-8"),
            (CACHE_CONTROL, "public, max-age=3600"),
        ],
        include_str!("../assets/toolbar-handshake.js"),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct StateQuery {
    pub path: Option<String>,
}

async fn build_state_json(
    state: &AppState,
    user: &User,
    role: &str,
    project: &Project,
    active_dep: Option<&Deployment>,
    req_path: &str,
) -> ApiResult<Value> {
    let dash = dashboard_url(state);
    let primary_map = primary_domains(state, &[project.id.as_str()]).await?;
    let primary_url = project_primary_url(state, project, primary_map.get(&project.id));
    let slug = project.slug.as_deref().unwrap_or(&project.id);

    let speed_on = project
        .config
        .get("speed_insights")
        .and_then(|v| v.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let analytics_on = project
        .config
        .get("web_analytics")
        .and_then(|v| v.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let can_manage =
        matches!(role, "owner" | "admin") || project.created_by_user_id == Some(user.id);

    let dep_json = if let Some(dep) = active_dep {
        let prev_id = if dep.environment_id == "prod"
            || project.environment_by_id(&dep.environment_id).is_some()
        {
            deploy::environment_alias(&state.db, project, &dep.environment_id)
                .await?
                .and_then(|a| a.previous_deployment_id)
        } else {
            None
        };
        let msg = dep
            .commit_meta
            .get("message")
            .and_then(|v| v.as_str())
            .and_then(|m| m.lines().next())
            .unwrap_or("");
        json!({
            "id": dep.id,
            "status": dep.status,
            "computed_status": dep.computed_status(),
            "conclusion": dep.conclusion,
            "environment_id": dep.environment_id,
            "branch": dep.branch,
            "commit_sha": dep.commit_sha,
            "commit_message": msg,
            "created_at": dep.created_at,
            "concluded_at": dep.concluded_at,
            "url": dep.url(slug, &state.settings),
            "immutable_url": format!("{}://{}", state.settings.url_scheme, dep.hostname(slug, &state.settings)),
            "can_rollback": prev_id.is_some(),
            "previous_deployment_id": prev_id,
        })
    } else {
        Value::Null
    };

    // Live container stats (2s cap), falling back to the latest sampled metric row.
    let mut stats = json!({ "running": false });
    if let Some(dep) = active_dep {
        let mut live: Option<Value> = None;
        if let Some(cid) = dep.container_id.as_deref() {
            let docker = if let Some(nid) = dep.remote_node_id.as_deref() {
                runway_core::docker::node_client(&state.db, nid, &state.crypto).await
            } else {
                state.docker.clone()
            };
            if let Some(docker) = docker {
                if let Ok(Some(s)) = tokio::time::timeout(
                    std::time::Duration::from_secs(2),
                    runway_core::docker::stats_snapshot(&docker, cid),
                )
                .await
                {
                    live = Some(json!({
                        "running": true,
                        "source": "live",
                        "cpu_pct": (s.cpu_pct * 100.0).round() / 100.0,
                        "mem_used": s.mem_used,
                        "mem_limit": s.mem_limit,
                        "net_rx": s.net_rx,
                        "net_tx": s.net_tx,
                        "pids": s.pids,
                    }));
                }
            }
        }
        if let Some(v) = live {
            stats = v;
        } else if let Ok(Some((cpu, mem, rx, tx, pids))) =
            sqlx::query_as::<_, (f64, i64, i64, i64, i64)>(
                "SELECT cpu_pct, mem_used, net_rx, net_tx, pids
             FROM deployment_metric WHERE deployment_id = $1
             ORDER BY ts DESC LIMIT 1",
            )
            .bind(&dep.id)
            .fetch_optional(&state.db)
            .await
        {
            stats = json!({
                "running": dep.container_status.as_deref() == Some("running"),
                "source": "sample",
                "cpu_pct": (cpu * 100.0).round() / 100.0,
                "mem_used": mem,
                "mem_limit": 0,
                "net_rx": rx,
                "net_tx": tx,
                "pids": pids,
            });
        }
    }

    type SpeedRow = (
        Option<f64>,
        Option<f64>,
        Option<f64>,
        Option<f64>,
        Option<f64>,
        i64,
    );
    let (lcp, fcp, inp, cls, ttfb, speed_views): SpeedRow = sqlx::query_as(
        "SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY lcp),
                percentile_cont(0.75) WITHIN GROUP (ORDER BY fcp),
                percentile_cont(0.75) WITHIN GROUP (ORDER BY inp),
                percentile_cont(0.75) WITHIN GROUP (ORDER BY cls),
                percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb),
                count(*)
         FROM rum_event
         WHERE project_id = $1 AND ts > now() - interval '7 days'",
    )
    .bind(&project.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or((None, None, None, None, None, 0));

    let (views, visitors): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(DISTINCT visitor) FROM analytics_event
         WHERE project_id = $1 AND kind = 'pageview' AND ts > now() - interval '7 days'",
    )
    .bind(&project.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or((0, 0));

    let path_views: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM analytics_event
         WHERE project_id = $1 AND kind = 'pageview' AND path = $2
           AND ts > now() - interval '7 days'",
    )
    .bind(&project.id)
    .bind(req_path)
    .fetch_one(&state.db)
    .await
    .unwrap_or(0);

    let recent_rows: Vec<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment WHERE project_id = $1 ORDER BY created_at DESC LIMIT 5",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await?;
    let recent: Vec<Value> = recent_rows
        .iter()
        .map(|d| {
            let msg = d
                .commit_meta
                .get("message")
                .and_then(|v| v.as_str())
                .and_then(|m| m.lines().next())
                .unwrap_or("");
            json!({
                "id": d.id,
                "status": d.status,
                "computed_status": d.computed_status(),
                "conclusion": d.conclusion,
                "environment_id": d.environment_id,
                "branch": d.branch,
                "commit_sha": d.commit_sha,
                "commit_message": msg,
                "created_at": d.created_at,
            })
        })
        .collect();

    let domains: Vec<String> = sqlx::query_scalar(
        "SELECT hostname FROM domain WHERE project_id = $1 AND status = 'active' AND type = 'route' ORDER BY id",
    )
    .bind(&project.id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();

    Ok(json!({
        "authenticated": true,
        "dashboard_origin": dash,
        "user": {
            "id": user.id,
            "email": user.email,
            "username": user.username,
            "role": role,
            "can_deploy": true,
            "can_manage": can_manage,
        },
        "project": {
            "id": project.id,
            "name": project.name,
            "slug": project.slug,
            "preset": project.config.get("preset"),
            "primary_url": primary_url,
            "url": project.url(&state.settings),
            "speed_insights_enabled": speed_on,
            "web_analytics_enabled": analytics_on,
        },
        "deployment": dep_json,
        "stats": stats,
        "speed": {
            "views": speed_views,
            "lcp": lcp,
            "fcp": fcp,
            "inp": inp,
            "cls": cls,
            "ttfb": ttfb,
        },
        "analytics": {
            "views": views,
            "visitors": visitors,
            "path": req_path,
            "path_views": path_views,
        },
        "recent_deployments": recent,
        "domains": domains,
    }))
}

fn private_no_store(mut res: Response) -> Response {
    res.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    res
}

/// `GET /_runway/toolbar/state` — returns 200 `{ authenticated: false, ... }`
/// for anonymous visitors (never 401), or full live project/deployment/stats
/// JSON when the user carries a valid `__runway_tb` cookie for this host.
pub async fn state(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<StateQuery>,
) -> ApiResult<Response> {
    let host = request_host(&headers);
    let dash = dashboard_url(&state);
    let same_site = same_site_host(&host, &state.settings.app_hostname);
    let Some(resolved) = resolve_host(&state, &host).await? else {
        return Ok(private_no_store(
            Json(json!({
                "authenticated": false,
                "dashboard_origin": dash,
                "same_site": same_site,
            }))
            .into_response(),
        ));
    };
    if !toolbar_enabled(&resolved.project) {
        return Ok(private_no_store(
            Json(json!({
                "authenticated": false,
                "dashboard_origin": dash,
                "same_site": same_site,
            }))
            .into_response(),
        ));
    }
    let Some((user, role)) = toolbar_user(&state, &headers, &resolved.project, &host).await else {
        return Ok(private_no_store(
            Json(json!({
                "authenticated": false,
                "dashboard_origin": dash,
                "same_site": same_site,
            }))
            .into_response(),
        ));
    };
    let req_path = q
        .path
        .as_deref()
        .map(runway_core::rum::sanitize_path)
        .unwrap_or_else(|| "/".into());
    let body = build_state_json(
        &state,
        &user,
        &role,
        &resolved.project,
        resolved.deployment.as_ref(),
        &req_path,
    )
    .await?;
    Ok(private_no_store(Json(body).into_response()))
}

/// `GET /_runway/toolbar/logs` — tail of the serving deployment's logs.
pub async fn logs(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    let host = request_host(&headers);
    let resolved = resolve_host(&state, &host)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let Some((_user, _role)) = toolbar_user(&state, &headers, &resolved.project, &host).await
    else {
        return Err(ApiError::unauthorized("toolbar session required"));
    };
    let Some(dep) = resolved.deployment else {
        return Ok(private_no_store(
            Json(json!({ "deployment_id": Value::Null, "lines": [] })).into_response(),
        ));
    };
    let lines = state.logs.tail(&dep.id, 60).await.unwrap_or_default();
    Ok(private_no_store(
        Json(json!({ "deployment_id": dep.id, "lines": lines })).into_response(),
    ))
}

#[derive(Deserialize)]
pub struct ExchangeBody {
    code: String,
    path: Option<String>,
}

/// `POST /_runway/toolbar/exchange` — trade a 30s `runway:toolbar-code` JWT
/// for a first-party `__runway_tb` cookie on this host.
pub async fn exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(body): Json<ExchangeBody>,
) -> ApiResult<Response> {
    check_csrf(&state, &headers)?;
    let host = request_host(&headers);
    let origin = request_origin(&state, &headers);
    let host_origin = format!("{}://{host}", state.settings.url_scheme);
    let resolved = resolve_host(&state, &host)
        .await?
        .ok_or_else(|| ApiError::not_found("project"))?;
    let claims = decode_toolbar_code(&state.settings.secret_key, body.code.trim())
        .ok_or_else(|| ApiError::unauthorized("invalid or expired toolbar code"))?;
    if claims.pid != resolved.project.id
        || (claims.origin != origin && claims.origin != host_origin)
    {
        return Err(ApiError::forbidden("toolbar code does not match this site"));
    }
    let user = user_by_id(&state, claims.sub).await?;
    let role: String =
        sqlx::query_scalar("SELECT role FROM team_member WHERE team_id = $1 AND user_id = $2")
            .bind(&resolved.project.team_id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| ApiError::forbidden("not a member of this project's team"))?;
    let session = mint_toolbar_session(
        &state.settings.secret_key,
        user.id,
        &resolved.project.id,
        &host,
        TB_MAX_AGE,
    )
    .map_err(ApiError::internal)?;
    let req_path = body
        .path
        .as_deref()
        .map(runway_core::rum::sanitize_path)
        .unwrap_or_else(|| "/".into());
    let payload = build_state_json(
        &state,
        &user,
        &role,
        &resolved.project,
        resolved.deployment.as_ref(),
        &req_path,
    )
    .await?;
    let jar = jar.add(tb_cookie(&state, session, TB_MAX_AGE as i64));
    Ok(private_no_store((jar, Json(payload)).into_response()))
}

#[derive(Deserialize)]
pub struct LoginQuery {
    next: Option<String>,
}

/// `GET /_runway/toolbar/login?next=/...` — cross-domain activation entrypoint.
pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<LoginQuery>,
) -> ApiResult<Response> {
    let host = request_host(&headers);
    let next = sanitize_next(q.next.as_deref());
    let Some(resolved) = resolve_host(&state, &host).await? else {
        return Ok(Redirect::to(&next).into_response());
    };
    let origin = request_origin(&state, &headers);
    let dash = dashboard_url(&state);
    let dest = format!(
        "{dash}/api/v1/projects/{}/site-toolbar/authorize?origin={}&next={}",
        resolved.project.id,
        encode_param(&origin),
        encode_param(&next),
    );
    Ok(private_no_store(Redirect::to(&dest).into_response()))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: String,
    next: Option<String>,
}

/// `GET /_runway/toolbar/callback?code=...&next=/...` — completes cross-domain
/// redirect activation, sets `__runway_tb` cookie, and returns to the page.
pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Query(q): Query<CallbackQuery>,
) -> ApiResult<Response> {
    let host = request_host(&headers);
    let origin = request_origin(&state, &headers);
    let host_origin = format!("{}://{host}", state.settings.url_scheme);
    let next = sanitize_next(q.next.as_deref());
    let Some(resolved) = resolve_host(&state, &host).await? else {
        return Ok(Redirect::to(&next).into_response());
    };
    let Some(claims) = decode_toolbar_code(&state.settings.secret_key, q.code.trim()) else {
        return Ok(Redirect::to(&next).into_response());
    };
    if claims.pid != resolved.project.id
        || (claims.origin != origin && claims.origin != host_origin)
    {
        return Ok(Redirect::to(&next).into_response());
    }
    let Ok(user) = user_by_id(&state, claims.sub).await else {
        return Ok(Redirect::to(&next).into_response());
    };
    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM team_member WHERE team_id = $1 AND user_id = $2)",
    )
    .bind(&resolved.project.team_id)
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(false);
    if !is_member {
        return Ok(Redirect::to(&next).into_response());
    }
    let session = mint_toolbar_session(
        &state.settings.secret_key,
        user.id,
        &resolved.project.id,
        &host,
        TB_MAX_AGE,
    )
    .map_err(ApiError::internal)?;
    let jar = jar.add(tb_cookie(&state, session, TB_MAX_AGE as i64));
    Ok(private_no_store((jar, Redirect::to(&next)).into_response()))
}

/// `POST /_runway/toolbar/redeploy`
pub async fn redeploy(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    check_csrf(&state, &headers)?;
    let host = request_host(&headers);
    let resolved = resolve_host(&state, &host)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let Some((user, _role)) = toolbar_user(&state, &headers, &resolved.project, &host).await else {
        return Err(ApiError::unauthorized("toolbar session required"));
    };
    let dep = resolved
        .deployment
        .ok_or_else(|| ApiError::bad_request("no deployment serving this host"))?;
    let new_dep =
        crate::routes::deployments::redeploy_dep(&state, user.id, &dep, &resolved.project).await?;
    let mut a = runway_core::audit::Audit::new("deployment.redeploy");
    a.user_id = Some(user.id);
    a.team_id = Some(resolved.project.team_id.clone());
    a.project_id = Some(resolved.project.id.clone());
    a.resource_type = Some("deployment");
    a.resource_id = Some(new_dep.id.clone());
    a.detail = Some("source=site_toolbar".into());
    runway_core::audit::log(&state.db, a).await;
    let dash = dashboard_url(&state);
    Ok(private_no_store(
        Json(json!({
            "id": new_dep.id,
            "status": new_dep.status,
            "dashboard_url": format!("{dash}/deployments/{}", new_dep.id),
        }))
        .into_response(),
    ))
}

/// `POST /_runway/toolbar/rollback`
pub async fn rollback(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    check_csrf(&state, &headers)?;
    let host = request_host(&headers);
    let resolved = resolve_host(&state, &host)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let Some((user, _role)) = toolbar_user(&state, &headers, &resolved.project, &host).await else {
        return Err(ApiError::unauthorized("toolbar session required"));
    };
    let env_id = resolved.environment_id.unwrap_or_else(|| "prod".into());
    let alias = deploy::rollback(
        &state.db,
        &state.bus,
        &state.settings,
        &resolved.project,
        &env_id,
    )
    .await?;
    let mut a = runway_core::audit::Audit::new("deployment.rollback");
    a.user_id = Some(user.id);
    a.team_id = Some(resolved.project.team_id.clone());
    a.project_id = Some(resolved.project.id.clone());
    a.resource_type = Some("deployment");
    a.resource_id = Some(alias.deployment_id.clone());
    a.detail = Some(format!("env={env_id} source=site_toolbar"));
    runway_core::audit::log(&state.db, a).await;
    Ok(private_no_store(
        Json(json!({
            "ok": true,
            "deployment_id": alias.deployment_id,
            "previous_deployment_id": alias.previous_deployment_id,
        }))
        .into_response(),
    ))
}

/// `POST /_runway/toolbar/reconcile`
pub async fn reconcile(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    check_csrf(&state, &headers)?;
    let host = request_host(&headers);
    let resolved = resolve_host(&state, &host)
        .await?
        .ok_or_else(|| ApiError::not_found("deployment"))?;
    let Some((user, role)) = toolbar_user(&state, &headers, &resolved.project, &host).await else {
        return Err(ApiError::unauthorized("toolbar session required"));
    };
    if let Some(dep) = &resolved.deployment {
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
                    let _ = sqlx::query(
                        "UPDATE deployment SET observed_status = $1, observed_exit_code = $2,
                         observed_at = now(), observed_last_seen_at = now(),
                         observed_missing_count = $3 WHERE id = $4",
                    )
                    .bind(&observed)
                    .bind(exit_code)
                    .bind(missing)
                    .bind(&dep.id)
                    .execute(&state.db)
                    .await;
                }
            }
        }
    }
    let fresh_dep = match &resolved.deployment {
        Some(d) => deploy::get(&state.db, &d.id).await?,
        None => None,
    };
    let body = build_state_json(
        &state,
        &user,
        &role,
        &resolved.project,
        fresh_dep.as_ref(),
        "/",
    )
    .await?;
    Ok(private_no_store(Json(body).into_response()))
}

/// `POST /_runway/toolbar/logout`
pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> ApiResult<Response> {
    check_csrf(&state, &headers)?;
    let jar = jar.remove(tb_cookie(&state, String::new(), 0));
    Ok(private_no_store(
        (jar, Json(json!({ "ok": true }))).into_response(),
    ))
}

#[derive(Deserialize)]
pub struct HandshakeQuery {
    origin: String,
}

fn handshake_response(origin: &str, code: Option<&str>) -> Response {
    let code_attr = code
        .map(|c| format!(r#" data-code="{c}""#))
        .unwrap_or_default();
    let html = format!(
        r#"<!doctype html><html lang="en"><meta charset="utf-8"><title>Runway</title>
<script src="/runway-toolbar-handshake.js" data-origin="{origin}"{code_attr}></script></html>"#
    );
    let mut response = Html(html).into_response();
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    if let Ok(policy) = HeaderValue::from_str(&format!(
        "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors {origin}"
    )) {
        response
            .extensions_mut()
            .insert(crate::SiteToolbarPolicy(policy));
    }
    response
}

/// `GET /api/v1/site-toolbar/handshake?origin=...` — called inside a hidden
/// 1x1 iframe from same-site hosted pages. Always returns 200 HTML (no 401
/// console noise) posting either `{ type: "runway-tb-code", code }` or
/// `{ type: "runway-tb-none" }`.
pub async fn handshake(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HandshakeQuery>,
) -> ApiResult<Response> {
    let Some((_url, host)) = valid_origin_str(&q.origin, &state.settings.url_scheme) else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let Some(user) = session_user_from_headers(&state, &headers).await else {
        return Ok(handshake_response(&q.origin, None));
    };
    let Ok(Some(resolved)) = resolve_host(&state, &host).await else {
        return Ok(handshake_response(&q.origin, None));
    };
    if !toolbar_enabled(&resolved.project) {
        return Ok(handshake_response(&q.origin, None));
    }
    let ok: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM team_member WHERE team_id = $1 AND user_id = $2)",
    )
    .bind(&resolved.project.team_id)
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .unwrap_or(false);
    if !ok {
        return Ok(handshake_response(&q.origin, None));
    }
    let Ok(code) = mint_toolbar_code(
        &state.settings.secret_key,
        user.id,
        &resolved.project.id,
        &q.origin,
    ) else {
        return Ok(handshake_response(&q.origin, None));
    };
    Ok(handshake_response(&q.origin, Some(&code)))
}

#[derive(Deserialize)]
pub struct AuthorizeQuery {
    origin: String,
    next: Option<String>,
}

/// `GET /api/v1/projects/{id}/site-toolbar/authorize?origin=...&next=...`
/// Redirects unauthenticated visitors to `/login?next=...` instead of 401.
pub async fn authorize(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<AuthorizeQuery>,
) -> ApiResult<Response> {
    let Some((_url, host)) = valid_origin_str(&q.origin, &state.settings.url_scheme) else {
        return Err(ApiError::bad_request("invalid site origin"));
    };
    let next = sanitize_next(q.next.as_deref());
    let Some(user) = session_user_from_headers(&state, &headers).await else {
        let self_path = format!(
            "/api/v1/projects/{id}/site-toolbar/authorize?origin={}&next={}",
            encode_param(&q.origin),
            encode_param(&next)
        );
        return Ok(
            Redirect::to(&format!("/login?next={}", encode_param(&self_path))).into_response(),
        );
    };
    let project = accessible_project(&state, user.id, &id).await?;
    if !host_allowed_for_project(&state, &project, &host).await? {
        return Err(ApiError::forbidden(
            "site origin does not belong to this project",
        ));
    }
    let code = mint_toolbar_code(&state.settings.secret_key, user.id, &project.id, &q.origin)
        .map_err(ApiError::internal)?;
    let dest = format!(
        "{}/_runway/toolbar/callback?code={}&next={}",
        q.origin,
        encode_param(&code),
        encode_param(&next)
    );
    Ok(private_no_store(Redirect::to(&dest).into_response()))
}

#[derive(Deserialize)]
pub struct LaunchQuery {
    url: String,
}

/// `GET /api/v1/projects/{id}/site-toolbar/launch?url=...` — one-click open
/// from the dashboard that activates first-party toolbar auth on ANY project
/// host (including cross-site custom domains).
pub async fn launch(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<LaunchQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    let parsed = reqwest::Url::parse(&q.url).map_err(|_| ApiError::bad_request("invalid url"))?;
    let origin = parsed.origin().ascii_serialization();
    let Some((_u, host)) = valid_origin_str(&origin, &state.settings.url_scheme) else {
        return Err(ApiError::bad_request(
            "url origin does not match instance scheme",
        ));
    };
    if !host_allowed_for_project(&state, &project, &host).await? {
        return Err(ApiError::forbidden("url does not belong to this project"));
    }
    if !toolbar_enabled(&project) {
        return Ok(private_no_store(Redirect::to(&q.url).into_response()));
    }
    let mut next = parsed.path().to_string();
    if next.is_empty() {
        next = "/".into();
    }
    if let Some(query) = parsed.query() {
        next.push('?');
        next.push_str(query);
    }
    let next = sanitize_next(Some(&next));
    let code = mint_toolbar_code(
        &state.settings.secret_key,
        user.user.id,
        &project.id,
        &origin,
    )
    .map_err(ApiError::internal)?;
    let dest = format!(
        "{origin}/_runway/toolbar/callback?code={}&next={}",
        encode_param(&code),
        encode_param(&next)
    );
    Ok(private_no_store(Redirect::to(&dest).into_response()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_next_blocks_open_redirects() {
        assert_eq!(sanitize_next(Some("/docs?a=1")), "/docs?a=1");
        assert_eq!(sanitize_next(Some("//evil.test")), "/");
        assert_eq!(sanitize_next(Some("/\\evil.test")), "/");
        assert_eq!(sanitize_next(Some("https://evil.test")), "/");
        assert_eq!(sanitize_next(None), "/");
    }

    #[test]
    fn same_site_host_checks_registrable_suffix() {
        assert!(same_site_host("herald.tdvorak.dev", "rw.tdvorak.dev"));
        assert!(same_site_host("app-team.tdvorak.dev", "rw.tdvorak.dev"));
        assert!(!same_site_host("bookra.eu", "rw.tdvorak.dev"));
        assert!(!same_site_host("invico.org", "rw.tdvorak.dev"));
    }
}
