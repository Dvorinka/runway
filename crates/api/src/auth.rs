//! Auth: session JWT (HS256 cookie) + `ak_` API keys (Bearer) + `dp_` deploy tokens.

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use chrono::Utc;
use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use runway_core::crypto::sha256_hex;
use runway_core::models::{ApiKey, User};

use crate::error::ApiError;
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
pub struct SessionClaims {
    pub sub: i64,
    pub iss: String,
    pub aud: String,
    pub iat: u64,
    pub exp: u64,
}

pub fn mint_session(secret: &str, user_id: i64, max_age: u64) -> anyhow::Result<String> {
    let now = Utc::now().timestamp() as u64;
    let claims = SessionClaims {
        sub: user_id,
        iss: "runway".into(),
        aud: "runway:auth".into(),
        iat: now,
        exp: now + max_age,
    };
    let key = EncodingKey::from_secret(secret.as_bytes())?;
    Ok(jsonwebtoken::encode(&Header::default(), &claims, &key)?)
}

/// Pre-2FA token — issued after a valid password when `totp_enabled`;
/// exchanged for a real session by the TOTP challenge. Distinct
/// audience so it can never authenticate as a session.
pub fn mint_pending(secret: &str, user_id: i64) -> anyhow::Result<String> {
    let now = Utc::now().timestamp() as u64;
    let claims = SessionClaims {
        sub: user_id,
        iss: "runway".into(),
        aud: "runway:pre2fa".into(),
        iat: now,
        exp: now + 300,
    };
    let key = EncodingKey::from_secret(secret.as_bytes())?;
    Ok(jsonwebtoken::encode(&Header::default(), &claims, &key)?)
}

pub fn decode_pending(secret: &str, token: &str) -> Option<i64> {
    let mut validation = Validation::default();
    validation.set_audience(&["runway:pre2fa"]);
    let key = DecodingKey::from_secret(secret.as_bytes()).ok()?;
    jsonwebtoken::decode::<SessionClaims>(token, &key, &validation)
        .ok()
        .map(|d| d.claims.sub)
}

fn decode_session(secret: &str, token: &str) -> Option<SessionClaims> {
    let mut validation = Validation::default();
    validation.set_audience(&["runway:auth"]);
    let key = DecodingKey::from_secret(secret.as_bytes()).ok()?;
    jsonwebtoken::decode::<SessionClaims>(token, &key, &validation)
        .ok()
        .map(|d| d.claims)
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ToolbarCodeClaims {
    pub sub: i64,
    pub pid: String,
    pub origin: String,
    pub iss: String,
    pub aud: String,
    pub iat: u64,
    pub exp: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ToolbarSessionClaims {
    pub sub: i64,
    pub pid: String,
    pub host: String,
    pub iss: String,
    pub aud: String,
    pub iat: u64,
    pub exp: u64,
}

pub fn mint_toolbar_code(
    secret: &str,
    user_id: i64,
    project_id: &str,
    origin: &str,
) -> anyhow::Result<String> {
    let now = Utc::now().timestamp() as u64;
    let claims = ToolbarCodeClaims {
        sub: user_id,
        pid: project_id.into(),
        origin: origin.into(),
        iss: "runway".into(),
        aud: "runway:toolbar-code".into(),
        iat: now,
        exp: now + 30,
    };
    let key = EncodingKey::from_secret(secret.as_bytes())?;
    Ok(jsonwebtoken::encode(&Header::default(), &claims, &key)?)
}

pub fn decode_toolbar_code(secret: &str, token: &str) -> Option<ToolbarCodeClaims> {
    let mut validation = Validation::default();
    validation.set_audience(&["runway:toolbar-code"]);
    let key = DecodingKey::from_secret(secret.as_bytes()).ok()?;
    jsonwebtoken::decode::<ToolbarCodeClaims>(token, &key, &validation)
        .ok()
        .map(|d| d.claims)
        .filter(|c| c.exp > Utc::now().timestamp() as u64)
}

pub fn mint_toolbar_session(
    secret: &str,
    user_id: i64,
    project_id: &str,
    host: &str,
    max_age: u64,
) -> anyhow::Result<String> {
    let now = Utc::now().timestamp() as u64;
    let claims = ToolbarSessionClaims {
        sub: user_id,
        pid: project_id.into(),
        host: host.into(),
        iss: "runway".into(),
        aud: "runway:toolbar".into(),
        iat: now,
        exp: now + max_age,
    };
    let key = EncodingKey::from_secret(secret.as_bytes())?;
    Ok(jsonwebtoken::encode(&Header::default(), &claims, &key)?)
}

pub fn decode_toolbar_session(secret: &str, token: &str) -> Option<ToolbarSessionClaims> {
    let mut validation = Validation::default();
    validation.set_audience(&["runway:toolbar"]);
    let key = DecodingKey::from_secret(secret.as_bytes()).ok()?;
    jsonwebtoken::decode::<ToolbarSessionClaims>(token, &key, &validation)
        .ok()
        .map(|d| d.claims)
        .filter(|c| c.exp > Utc::now().timestamp() as u64)
}

/// User id from a session JWT, if valid and unexpired.
pub(crate) fn session_user_id(secret: &str, token: &str) -> Option<i64> {
    decode_session(secret, token)
        .filter(|c| c.exp > Utc::now().timestamp() as u64)
        .map(|c| c.sub)
}

/// The `ak_` API key principal that authenticated a request. Sessions
/// carry `None`. Handlers use this for project-scope filtering, cache
/// isolation, MCP tool authorization, and agent audit attribution.
#[derive(Debug, Clone)]
pub struct ApiKeyPrincipal {
    pub id: String,
    pub name: String,
    pub project_id: Option<String>,
    pub scopes: Vec<String>,
}

/// Authenticated user — cookie session or `Authorization: Bearer ak_...`.
#[derive(Clone)]
pub struct AuthUser {
    pub user: User,
    pub api_key: Option<ApiKeyPrincipal>,
}

impl AuthUser {
    /// Which credential authenticated this request. Used in every
    /// private ETag cache key so a project-scoped key can never read a
    /// response cached by the session or another key.
    pub fn cache_identity(&self) -> String {
        match &self.api_key {
            None => "session".to_string(),
            Some(key) => {
                let mut scopes = key.scopes.clone();
                scopes.sort();
                scopes.dedup();
                format!(
                    "key:{}:project:{}:scopes:{}",
                    key.id,
                    key.project_id.as_deref().unwrap_or("*"),
                    scopes.join(",")
                )
            }
        }
    }

    /// Project a restricted key is pinned to, if any.
    pub fn project_scope(&self) -> Option<&str> {
        self.api_key.as_ref().and_then(|k| k.project_id.as_deref())
    }

    pub fn api_key_id(&self) -> Option<&str> {
        self.api_key.as_ref().map(|k| k.id.as_str())
    }

    /// True for any restricted key (`scopes` or `project_id` set).
    pub fn is_restricted_key(&self) -> bool {
        self.api_key
            .as_ref()
            .is_some_and(|k| k.project_id.is_some() || !k.scopes.is_empty())
    }

    /// True when the key has the named scope or is unrestricted (a
    /// session, or an `ak_` key with no scopes and no project limit).
    pub fn has_scope(&self, scope: &str) -> bool {
        match &self.api_key {
            None => true,
            Some(key) => {
                (key.project_id.is_none() && key.scopes.is_empty())
                    || key.scopes.iter().any(|s| s == scope)
            }
        }
    }

    /// True when this principal may act on `project_id`.
    pub fn allows_project(&self, project_id: &str) -> bool {
        match self.project_scope() {
            None => true,
            Some(allowed) => allowed == project_id,
        }
    }
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        // Bearer api key first.
        if let Some(token) = bearer_token(parts) {
            if let Some(raw) = token.strip_prefix("ak_") {
                let hash = sha256_hex(&format!("ak_{raw}"));
                let key: Option<ApiKey> =
                    sqlx::query_as("SELECT * FROM api_key WHERE token = $1 AND status = 'active'")
                        .bind(&hash)
                        .fetch_optional(&state.db)
                        .await
                        .map_err(ApiError::from)?;
                if let Some(key) = key {
                    authorize_key(state, &key, &parts.method, parts.uri.path()).await?;
                    sqlx::query(
                        "UPDATE api_key SET last_used_at = now()
                 WHERE id = $1
                   AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
                    )
                    .bind(&key.id)
                    .execute(&state.db)
                    .await
                    .ok();
                    let user = user_by_id(state, key.user_id).await?;
                    return Ok(Self {
                        user,
                        api_key: Some(ApiKeyPrincipal {
                            id: key.id.clone(),
                            name: key.name.clone(),
                            project_id: key.project_id.clone(),
                            scopes: key
                                .scopes
                                .as_array()
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|v| v.as_str().map(String::from))
                                        .collect()
                                })
                                .unwrap_or_default(),
                        }),
                    });
                }
            }
            return Err(ApiError::unauthorized("invalid credentials"));
        }

        // Cookie session.
        let cookie_header = parts
            .headers
            .get(axum::http::header::COOKIE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let token = cookie_header
            .split(';')
            .filter_map(|pair| pair.trim().split_once('='))
            .find(|(k, _)| *k == state.settings.session_cookie)
            .map(|(_, v)| v.to_string());
        let Some(token) = token else {
            return Err(ApiError::unauthorized("authentication required"));
        };
        let Some(claims) = decode_session(&state.settings.secret_key, &token) else {
            return Err(ApiError::unauthorized("invalid session"));
        };
        let user = user_by_id(state, claims.sub).await?;
        if let Some(cutoff) = user.tokens_invalid_before {
            if (claims.iat as i64) < cutoff.timestamp() {
                return Err(ApiError::unauthorized("session revoked"));
            }
        }
        Ok(Self {
            user,
            api_key: None,
        })
    }
}

/// Optional authenticated user — for endpoints that are public on an
/// opt-in basis (e.g. `public_inspect` deployment manifests).
pub struct OptionalAuth(pub Option<AuthUser>);

impl FromRequestParts<AppState> for OptionalAuth {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let has_bearer = parts
            .headers
            .get(axum::http::header::AUTHORIZATION)
            .is_some();
        let has_cookie = parts.headers.get(axum::http::header::COOKIE).is_some();
        if !has_bearer && !has_cookie {
            return Ok(Self(None));
        }
        let user = AuthUser::from_request_parts(parts, state).await?;
        Ok(Self(Some(user)))
    }
}

/// What a restricted `ak_` key may be granted.
pub const KEY_SCOPES: [&str; 4] = ["read", "deploy", "env", "manage"];

/// Resource and capability a request needs from a restricted key.
#[derive(Debug, PartialEq)]
struct KeyAccess<'a> {
    /// `("projects", id)` or `("deployments", id)`.
    resource: (&'a str, &'a str),
    scope: &'static str,
}

/// Map a request to the access it needs. `None` = off limits for every
/// restricted key. New routes are off limits until they are listed here,
/// so forgetting one fails closed.
fn key_access<'a>(method: &axum::http::Method, path: &'a str) -> Option<KeyAccess<'a>> {
    let read = method == axum::http::Method::GET;
    // User-scoped collections a read-capable key may list. Project-scoped
    // keys get only their project's rows; handlers enforce that filter.
    match path {
        "/api/v1/projects" | "/api/v1/deployments" | "/api/v1/notifications" if read => {
            return Some(KeyAccess {
                resource: ("collection", path),
                scope: "read",
            });
        }
        _ => {}
    }
    let mut seg = path.strip_prefix("/api/v1/")?.splitn(3, '/');
    let (kind, id, rest) = (seg.next()?, seg.next()?, seg.next().unwrap_or(""));
    if id.is_empty() {
        return None;
    }
    let scope = match (kind, rest) {
        // Export carries decrypted env values, not just keys.
        ("projects", "env" | "export") => "env",
        ("projects", r) if r.starts_with("protection/") => "manage",
        ("deployments", _) if method == axum::http::Method::PATCH => "manage",
        ("projects" | "deployments", _) if read => "read",
        ("projects", "deployments" | "deployments/upload") => "deploy",
        ("projects", r) if r.starts_with("environments/") && r.ends_with("/rollback") => "deploy",
        ("deployments", _) => "deploy",
        ("projects", _) => "manage",
        _ => return None,
    };
    Some(KeyAccess {
        resource: (kind, id),
        scope,
    })
}

/// Enforce `api_key.project_id` + `api_key.scopes`. Unrestricted keys pass.
/// Runs in the extractor, so no route can forget it.
async fn authorize_key(
    state: &AppState,
    key: &ApiKey,
    method: &axum::http::Method,
    path: &str,
) -> Result<(), ApiError> {
    let scopes: Vec<&str> = key
        .scopes
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str()).collect())
        .unwrap_or_default();
    if key.project_id.is_none() && scopes.is_empty() {
        return Ok(());
    }
    // `runway login` and `runway doctor` check who the key belongs to.
    if method == axum::http::Method::GET && path == "/api/auth/me" {
        return Ok(());
    }
    // MCP authorizes each tool call against the key's scopes and project
    // binding inside the handler; the transport itself needs only a valid key.
    if path == "/api/mcp" || (method == axum::http::Method::GET && path == "/api/v1/openapi.json") {
        return Ok(());
    }
    let access = key_access(method, path)
        .ok_or_else(|| ApiError::forbidden("this API key is restricted and cannot do this"))?;
    if !scopes.is_empty() && !scopes.contains(&access.scope) {
        return Err(ApiError::forbidden(format!(
            "this API key lacks the '{}' scope",
            access.scope
        )));
    }
    if let Some(allowed) = &key.project_id {
        let (kind, id) = access.resource;
        if kind != "collection" {
            let same = if kind == "projects" {
                allowed == id
            } else {
                sqlx::query_scalar::<_, String>("SELECT project_id FROM deployment WHERE id = $1")
                    .bind(id)
                    .fetch_optional(&state.db)
                    .await?
                    .as_ref()
                    == Some(allowed)
            };
            if !same {
                return Err(ApiError::forbidden(
                    "this API key is restricted to another project",
                ));
            }
        }
    }
    Ok(())
}

fn bearer_token(parts: &Parts) -> Option<String> {
    parts
        .headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(String::from)
}

pub async fn user_by_id(state: &AppState, id: i64) -> Result<User, ApiError> {
    let user: Option<User> =
        sqlx::query_as("SELECT * FROM \"user\" WHERE id = $1 AND status = 'active'")
            .bind(id)
            .fetch_optional(&state.db)
            .await
            .map_err(ApiError::from)?;
    user.ok_or_else(|| ApiError::unauthorized("user not found"))
}

/// Verify a `dp_` deploy token; returns (token row, project id).
pub async fn verify_deploy_token(
    state: &AppState,
    raw: &str,
) -> Result<runway_core::models::DeployToken, ApiError> {
    let hash = sha256_hex(raw);
    let token: Option<runway_core::models::DeployToken> =
        sqlx::query_as("SELECT * FROM deploy_token WHERE token = $1 AND status = 'active'")
            .bind(&hash)
            .fetch_optional(&state.db)
            .await
            .map_err(ApiError::from)?;
    let Some(token) = token else {
        return Err(ApiError::unauthorized("invalid deploy token"));
    };
    sqlx::query(
        "UPDATE deploy_token SET last_used_at = now()
                 WHERE id = $1
                   AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
    )
    .bind(&token.id)
    .execute(&state.db)
    .await
    .ok();
    Ok(token)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_and_pending_jwt_roundtrip() {
        let secret = "test-secret-key-for-jwt";
        let tok = mint_session(secret, 42, 3600).expect("mint_session");
        assert_eq!(session_user_id(secret, &tok), Some(42));
        assert_eq!(session_user_id("wrong-secret", &tok), None);
        assert_eq!(decode_pending(secret, &tok), None);

        let pending = mint_pending(secret, 99).expect("mint_pending");
        assert_eq!(decode_pending(secret, &pending), Some(99));
        assert_eq!(session_user_id(secret, &pending), None);

        let tb_code = mint_toolbar_code(secret, 7, "proj1", "https://site.test").expect("tb_code");
        assert!(decode_toolbar_code(secret, &tb_code).is_some());
        assert_eq!(session_user_id(secret, &tb_code), None);
        assert!(decode_toolbar_session(secret, &tb_code).is_none());

        let tb_sess =
            mint_toolbar_session(secret, 7, "proj1", "site.test", 3600).expect("tb_session");
        assert!(decode_toolbar_session(secret, &tb_sess).is_some());
        assert_eq!(session_user_id(secret, &tb_sess), None);
        assert!(decode_toolbar_code(secret, &tb_sess).is_none());
    }

    fn scope(method: axum::http::Method, path: &str) -> Option<&'static str> {
        super::key_access(&method, path).map(|a| a.scope)
    }

    #[test]
    fn restricted_keys_fail_closed() {
        use axum::http::Method;
        // Account, team, admin and instance routes: never. Minting a key
        // here would turn a restricted key into a full one.
        for path in [
            "/api/v1/keys",
            "/api/v1/teams/t1",
            "/api/v1/admin/jobs",
            "/api/auth/password",
            "/api/v1/projects/",
        ] {
            assert_eq!(scope(Method::GET, path), None, "{path}");
            assert_eq!(scope(Method::POST, path), None, "{path}");
        }
        // Read-only collection lists are allowed for read keys; writes stay closed.
        for path in [
            "/api/v1/projects",
            "/api/v1/deployments",
            "/api/v1/notifications",
        ] {
            assert_eq!(scope(Method::GET, path), Some("read"), "{path}");
            assert_eq!(scope(Method::POST, path), None, "{path}");
        }
    }

    #[test]
    fn key_scopes_by_route() {
        use axum::http::Method;
        let p = "/api/v1/projects/p1";
        for (method, path, want) in [
            (Method::GET, p.to_string(), "read"),
            (Method::DELETE, p.to_string(), "manage"),
            (Method::GET, format!("{p}/logs"), "read"),
            (Method::GET, format!("{p}/env"), "env"),
            (Method::PATCH, format!("{p}/env"), "env"),
            (Method::GET, format!("{p}/export"), "env"),
            (
                Method::GET,
                format!("{p}/protection/bypass-secret"),
                "manage",
            ),
            (Method::POST, format!("{p}/deployments/upload"), "deploy"),
            (
                Method::POST,
                format!("{p}/environments/prod/rollback"),
                "deploy",
            ),
            (Method::POST, format!("{p}/domains"), "manage"),
            (Method::GET, "/api/v1/deployments/d1/logs".into(), "read"),
            (Method::GET, "/api/v1/deployments/d1/source".into(), "read"),
            (Method::PATCH, "/api/v1/deployments/d1".into(), "manage"),
            (
                Method::GET,
                "/api/v1/deployments/d1/manifest".into(),
                "read",
            ),
            (
                Method::POST,
                "/api/v1/deployments/d1/promote".into(),
                "deploy",
            ),
        ] {
            assert_eq!(scope(method, &path), Some(want), "{path}");
        }
    }
}
