//! Managed service plane (`/_runway/*`).
//!
//! Same-origin data-plane endpoints for projects that enabled blob or KV.
//! Host resolves the project; `rk_`/`rkp_` bearer tokens authorize access.
//! Errors use the service-plane envelope `{error:{code,message,...}}`.

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query, State};
use axum::http::header::{
    CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::models::{BlobObject, Project, ServiceToken, Storage};
use runway_core::service::{self, KIND_PUBLISHABLE, KIND_SECRET};

use crate::state::AppState;

const KV_VALUE_MAX: usize = 64 * 1024;
const KV_KEYS_DEFAULT: i64 = 10_000;
const KV_BYTES_DEFAULT: i64 = 64 * 1024 * 1024;
const BLOB_BYTES_DEFAULT: i64 = 1024 * 1024 * 1024;
const KV_PAGE: i64 = 100;
/// Public blob reads per client IP and project. An image gallery is a few
/// dozen reads per page view, so this only stops scraping loops.
const BLOB_GETS_PER_HOUR: u32 = 5_000;

pub(crate) struct ServiceError {
    status: StatusCode,
    code: &'static str,
    message: String,
    details: Value,
}

impl ServiceError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            details: json!({}),
        }
    }
    fn internal(e: impl std::fmt::Display) -> Self {
        tracing::error!(error = %e, "service-plane internal error");
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "internal server error",
        )
    }
    fn not_found() -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", "not found")
    }
    fn unauthorized() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "invalid service token",
        )
    }
    fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }
    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }
    fn quota(bucket: &'static str, current: i64, limit: i64) -> Self {
        let mut e = Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "quota_exceeded",
            format!("quota exceeded for {bucket}"),
        );
        e.details = json!({"bucket": bucket, "current": current, "limit": limit});
        e
    }
    fn rate_limited(retry_after: u64) -> Self {
        let mut e = Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "rate limit exceeded",
        );
        e.details = json!({"retryAfterSeconds": retry_after});
        e
    }
}

impl IntoResponse for ServiceError {
    fn into_response(self) -> Response {
        let mut err = serde_json::Map::new();
        err.insert("code".into(), json!(self.code));
        err.insert("message".into(), json!(self.message));
        if let Some(obj) = self.details.as_object() {
            for (k, v) in obj {
                err.insert(k.clone(), v.clone());
            }
        }
        let mut res = (self.status, Json(json!({ "error": Value::Object(err) }))).into_response();
        if self.status == StatusCode::TOO_MANY_REQUESTS {
            if let Some(secs) = self
                .details
                .get("retryAfterSeconds")
                .and_then(|v| v.as_u64())
            {
                if let Ok(v) = HeaderValue::from_str(&secs.to_string()) {
                    res.headers_mut().insert("retry-after", v);
                }
            }
        }
        res
    }
}

impl From<sqlx::Error> for ServiceError {
    fn from(e: sqlx::Error) -> Self {
        Self::internal(e)
    }
}
impl From<runway_core::Error> for ServiceError {
    fn from(e: runway_core::Error) -> Self {
        Self::internal(e)
    }
}
impl From<std::io::Error> for ServiceError {
    fn from(e: std::io::Error) -> Self {
        Self::internal(e)
    }
}

type SResult<T> = std::result::Result<T, ServiceError>;

#[derive(Clone)]
struct Primitive {
    storage: Storage,
    link_secrets: Value,
}

pub(crate) async fn primitive(
    state: &AppState,
    project_id: &str,
    kind: &str,
) -> SResult<Option<(Storage, Value)>> {
    let storage: Option<Storage> = sqlx::query_as(
        "SELECT s.* FROM storage_project sp
         JOIN storage s ON s.id = sp.storage_id
         WHERE sp.project_id = $1 AND s.type = $2 AND s.status = 'active'
         ORDER BY sp.created_at LIMIT 1",
    )
    .bind(project_id)
    .bind(kind)
    .fetch_optional(&state.db)
    .await?;
    let Some(storage) = storage else {
        return Ok(None);
    };
    let secrets: Value = sqlx::query_scalar(
        "SELECT secrets FROM storage_project WHERE storage_id = $1 AND project_id = $2",
    )
    .bind(&storage.id)
    .bind(project_id)
    .fetch_one(&state.db)
    .await?;
    Ok(Some((storage, secrets)))
}

async fn primitive_checked(
    state: &AppState,
    project_id: &str,
    kind: &str,
) -> SResult<Option<Primitive>> {
    Ok(primitive(state, project_id, kind)
        .await?
        .map(|(storage, link_secrets)| Primitive {
            storage,
            link_secrets,
        }))
}

async fn host_project(state: &AppState, headers: &HeaderMap) -> SResult<(Project, String)> {
    let raw_host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let host = crate::routes::host::request_host(headers);
    let project = crate::routes::host::project_for_host(state, &host)
        .await
        .map_err(|e| ServiceError::internal(e.message))?
        .ok_or_else(ServiceError::not_found)?;
    Ok((project, raw_host))
}

async fn active_project(
    state: &AppState,
    headers: &HeaderMap,
    kind: &str,
) -> SResult<(Project, Primitive, String)> {
    let (project, raw_host) = host_project(state, headers).await?;
    let prim = primitive_checked(state, &project.id, kind)
        .await?
        .ok_or_else(ServiceError::not_found)?;
    Ok((project, prim, raw_host))
}

async fn authenticate(
    state: &AppState,
    headers: &HeaderMap,
    project_id: &str,
) -> SResult<ServiceToken> {
    let raw = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(ServiceError::unauthorized)?;
    let hash = service::token_hash(raw);
    let token: Option<ServiceToken> =
        sqlx::query_as("SELECT * FROM service_token WHERE token_hash = $1 AND revoked_at IS NULL")
            .bind(&hash)
            .fetch_optional(&state.db)
            .await?;
    let token = token
        .filter(|t| t.project_id == project_id)
        .ok_or_else(ServiceError::unauthorized)?;
    // Throttled touch: at most one write per token per minute.
    sqlx::query(
        "UPDATE service_token SET last_used_at = now()
         WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
    )
    .bind(&token.id)
    .execute(&state.db)
    .await
    .ok();
    Ok(token)
}

fn require_secret(token: &ServiceToken) -> SResult<()> {
    if token.kind == KIND_SECRET {
        Ok(())
    } else {
        Err(ServiceError::forbidden("secret service token required"))
    }
}

fn check_rate(state: &AppState, bucket: &str, limit: u32) -> SResult<()> {
    use std::time::{SystemTime, UNIX_EPOCH};
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let window = now / 3600;
    let mut rates = state
        .service_rates
        .lock()
        .map_err(|_| ServiceError::internal("rate limiter lock"))?;
    // Buckets carry client IPs: drop finished windows or the map grows forever.
    if rates.len() > 10_000 {
        rates.retain(|_, (_, w)| *w == window);
    }
    let entry = rates.entry(bucket.to_string()).or_insert((0, window));
    if entry.1 != window {
        *entry = (0, window);
    }
    if entry.0 >= limit {
        return Err(ServiceError::rate_limited(3600 - (now % 3600)));
    }
    entry.0 += 1;
    Ok(())
}

/// Rate-limit key only, never an auth input. Behind a Cloudflare tunnel
/// Traefik sees one peer for every visitor, so the edge header comes first.
fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("cf-connecting-ip")
        .or_else(|| headers.get("x-forwarded-for"))
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            headers
                .get("x-real-ip")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("unknown")
        .chars()
        .take(80)
        .collect()
}

fn public_write_enabled(prim: &Primitive) -> bool {
    prim.link_secrets
        .get("public_write")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

fn config_i64(storage: &Storage, key: &str, default: i64) -> i64 {
    storage
        .config
        .get(key)
        .and_then(|v| v.as_i64())
        .filter(|v| *v >= 0)
        .unwrap_or(default)
}

/// `GET /_runway/config` — publishable token + enabled primitives.
pub(crate) async fn config(State(state): State<AppState>, headers: HeaderMap) -> SResult<Response> {
    let (project, _) = host_project(&state, &headers).await?;
    let blob = primitive(&state, &project.id, "blob").await?.is_some();
    let kv = primitive(&state, &project.id, "kv").await?.is_some();
    if !blob && !kv {
        return Err(ServiceError::not_found());
    }
    let tokens = service::ensure_pair(&state.db, &state.crypto, &project.id).await?;
    Ok(Json(json!({
        "publicToken": tokens.publishable,
        "services": { "blob": blob, "kv": kv }
    }))
    .into_response())
}

fn validate_kv_key(key: &str) -> SResult<()> {
    if key.is_empty() || key.len() > 1024 || key.starts_with('/') {
        return Err(ServiceError::bad_request("invalid kv key"));
    }
    if key.split('/').any(|segment| segment == "..") {
        return Err(ServiceError::bad_request(
            "kv key may not contain '..' segments",
        ));
    }
    let valid = key.chars().all(|c| {
        if c.is_ascii() {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '~' | '/' | '-')
        } else {
            !c.is_control()
        }
    });
    if !valid {
        return Err(ServiceError::bad_request("invalid kv key character"));
    }
    Ok(())
}

fn require_public_key(token: &ServiceToken, key: &str) -> SResult<()> {
    if token.kind == KIND_PUBLISHABLE && !key.starts_with("public/") {
        return Err(ServiceError::forbidden(
            "publishable tokens are limited to public/ keys",
        ));
    }
    Ok(())
}

fn validate_kv_prefix(prefix: &str) -> SResult<()> {
    if !prefix.is_empty()
        && (prefix.len() > 1024 || prefix.starts_with('/') || prefix.split('/').any(|s| s == ".."))
    {
        return Err(ServiceError::bad_request("invalid kv prefix"));
    }
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct KvListQuery {
    prefix: Option<String>,
    cursor: Option<String>,
}

/// `GET /_runway/kv` — keyset-paginated metadata list, page size 100.
pub(crate) async fn kv_list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<KvListQuery>,
) -> SResult<Response> {
    let (project, _, _) = active_project(&state, &headers, "kv").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    let prefix = q.prefix.unwrap_or_default();
    validate_kv_prefix(&prefix)?;
    if token.kind == KIND_PUBLISHABLE && !prefix.is_empty() && !prefix.starts_with("public/") {
        return Err(ServiceError::forbidden(
            "publishable tokens are limited to public/ keys",
        ));
    }
    let prefix = if token.kind == KIND_PUBLISHABLE && prefix.is_empty() {
        "public/".to_string()
    } else {
        prefix
    };

    let rows: Vec<(String, i64, String, chrono::DateTime<chrono::Utc>)> =
        match &q.cursor {
            Some(cursor) => sqlx::query_as(
                "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
                 WHERE project_id = $1 AND starts_with(key, $2) AND key > $3
                 ORDER BY key LIMIT $4",
            )
            .bind(&project.id)
            .bind(&prefix)
            .bind(cursor)
            .bind(KV_PAGE + 1)
            .fetch_all(&state.db)
            .await?,
            None => sqlx::query_as(
                "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
                 WHERE project_id = $1 AND starts_with(key, $2)
                 ORDER BY key LIMIT $3",
            )
            .bind(&project.id)
            .bind(&prefix)
            .bind(KV_PAGE + 1)
            .fetch_all(&state.db)
            .await?,
        };
    let has_more = rows.len() as i64 > KV_PAGE;
    let entries: Vec<Value> = rows
        .into_iter()
        .take(KV_PAGE as usize)
        .map(|(key, size, content_type, updated_at)| {
            json!({"key": key, "size": size, "contentType": content_type, "updatedAt": updated_at})
        })
        .collect();
    let next_cursor = if has_more {
        entries
            .last()
            .and_then(|v| v["key"].as_str().map(str::to_string))
    } else {
        None
    };
    Ok(Json(json!({ "entries": entries, "nextCursor": next_cursor })).into_response())
}

/// `GET /_runway/kv/{key}` — raw value with its stored content type.
pub(crate) async fn kv_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> SResult<Response> {
    let (project, _, _) = active_project(&state, &headers, "kv").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    validate_kv_key(&key)?;
    require_public_key(&token, &key)?;
    let row: Option<(Vec<u8>, String)> = sqlx::query_as(
        "SELECT value, content_type FROM kv_entry WHERE project_id = $1 AND key = $2",
    )
    .bind(&project.id)
    .bind(&key)
    .fetch_optional(&state.db)
    .await?;
    let Some((value, content_type)) = row else {
        return Err(ServiceError::not_found());
    };
    let mut res = Body::from(value).into_response();
    if let Ok(ct) = HeaderValue::from_str(&content_type) {
        res.headers_mut().insert(CONTENT_TYPE, ct);
    }
    // Values are user-written and served from the app's own origin.
    harden(&mut res);
    Ok(res)
}

/// Stored bytes must never run as a page on the app's origin.
fn harden(res: &mut Response) {
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res.headers_mut().insert(
        CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
}

/// `PUT /_runway/kv/{key}` — upsert opaque bytes (≤64 KiB).
pub(crate) async fn kv_put(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
    body: Bytes,
) -> SResult<Response> {
    let (project, prim, _) = active_project(&state, &headers, "kv").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    validate_kv_key(&key)?;
    require_public_key(&token, &key)?;
    if token.kind == KIND_PUBLISHABLE {
        if !public_write_enabled(&prim) {
            return Err(ServiceError::forbidden("public writes are disabled"));
        }
        check_rate(
            &state,
            &format!("kv-put:{}:{}", project.id, client_ip(&headers)),
            600,
        )?;
    }
    if body.len() > KV_VALUE_MAX {
        return Err(ServiceError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "value_too_large",
            "kv values are limited to 64 KiB",
        ));
    }
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 100)
        .unwrap_or_else(|| "application/octet-stream".into());

    let old: Option<(i64,)> = sqlx::query_as(
        "SELECT octet_length(value)::bigint FROM kv_entry WHERE project_id = $1 AND key = $2",
    )
    .bind(&project.id)
    .bind(&key)
    .fetch_optional(&state.db)
    .await?;
    let (keys, bytes): (i64, i64) = sqlx::query_as(
        "SELECT count(*)::bigint, COALESCE(sum(octet_length(value)),0)::bigint
         FROM kv_entry WHERE project_id = $1",
    )
    .bind(&project.id)
    .fetch_one(&state.db)
    .await?;
    let key_limit = config_i64(&prim.storage, "quota_keys", KV_KEYS_DEFAULT);
    let byte_limit = config_i64(&prim.storage, "quota_bytes", KV_BYTES_DEFAULT);
    if old.is_none() && keys >= key_limit {
        return Err(ServiceError::quota("kv_keys", keys, key_limit));
    }
    let next_bytes = bytes - old.map(|v| v.0).unwrap_or(0) + body.len() as i64;
    if next_bytes > byte_limit {
        return Err(ServiceError::quota("kv_bytes", bytes, byte_limit));
    }

    sqlx::query(
        "INSERT INTO kv_entry (project_id, key, value, content_type, updated_at)
         VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (project_id, key) DO UPDATE SET
           value = EXCLUDED.value, content_type = EXCLUDED.content_type, updated_at = now()",
    )
    .bind(&project.id)
    .bind(&key)
    .bind(body.as_ref())
    .bind(&content_type)
    .execute(&state.db)
    .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `DELETE /_runway/kv/{key}` — idempotent delete.
pub(crate) async fn kv_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> SResult<Response> {
    let (project, prim, _) = active_project(&state, &headers, "kv").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    validate_kv_key(&key)?;
    require_public_key(&token, &key)?;
    if token.kind == KIND_PUBLISHABLE && !public_write_enabled(&prim) {
        return Err(ServiceError::forbidden("public writes are disabled"));
    }
    sqlx::query("DELETE FROM kv_entry WHERE project_id = $1 AND key = $2")
        .bind(&project.id)
        .bind(&key)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

fn sanitize_content_type(headers: &HeaderMap) -> String {
    headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 100)
        .unwrap_or_else(|| "application/octet-stream".into())
}

fn blocked_content_type(content_type: &str) -> bool {
    let ct = content_type.to_ascii_lowercase();
    ct == "text/html"
        || ct == "application/xhtml+xml"
        || ct.contains("javascript")
        || ct.contains("ecmascript")
        || ct.contains("msdownload")
        || ct.contains("msdos-program")
        || ct.contains("msi")
        || ct.contains("portable-executable")
        || ct.contains("x-executable")
        || ct.contains("x-elf")
        || ct.contains("mach")
        || ct.contains("java-archive")
        || ct.contains("x-sh")
        || ct.contains("shellscript")
        || ct.contains("x-bat")
        || ct.contains("x-csh")
        || ct.contains("x-php")
        || ct.contains("x-python")
        || ct.contains("x-ruby")
        || ct.contains("x-perl")
}

fn blocked_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(b"MZ")
        || bytes.starts_with(b"\x7fELF")
        || bytes.starts_with(b"#!")
        || bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xce])
        || bytes.starts_with(&[0xce, 0xfa, 0xed, 0xfe])
        || bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xcf])
        || bytes.starts_with(&[0xcf, 0xfa, 0xed, 0xfe])
        || bytes.starts_with(&[0xca, 0xfe, 0xba, 0xbe])
}

fn reject_executable(content_type: &str, leading: &[u8]) -> SResult<()> {
    if blocked_content_type(content_type) || blocked_magic(leading) {
        return Err(ServiceError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_content_type",
            "executable, installer, script, HTML, and JavaScript blobs are not accepted",
        ));
    }
    Ok(())
}

fn sanitize_name(raw: Option<&str>) -> Option<String> {
    let raw = raw?;
    let raw = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let out: String = raw.chars().filter(|c| !c.is_control()).take(255).collect();
    let out = out.trim();
    (!out.is_empty()).then(|| out.to_string())
}

#[derive(Deserialize)]
pub(crate) struct BlobUploadQuery {
    visibility: Option<String>,
    public: Option<bool>,
    name: Option<String>,
}

async fn blob_upload_inner(
    state: AppState,
    headers: HeaderMap,
    visibility: Option<String>,
    name: Option<String>,
    body: Body,
) -> SResult<Response> {
    let (project, prim, raw_host) = active_project(&state, &headers, "blob").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    let visibility = visibility.unwrap_or_else(|| "private".into());
    if visibility != "public" && visibility != "private" {
        return Err(ServiceError::bad_request(
            "visibility must be public or private",
        ));
    }
    if visibility == "private" {
        require_secret(&token)?;
    } else if token.kind == KIND_PUBLISHABLE {
        if !public_write_enabled(&prim) {
            return Err(ServiceError::forbidden("public writes are disabled"));
        }
        check_rate(
            &state,
            &format!("blob-put:{}:{}", project.id, client_ip(&headers)),
            60,
        )?;
    }

    let content_type = sanitize_content_type(&headers);
    let id = runway_core::slugify::token_hex(16);
    let rel_dir = format!("blobs/{}", project.id);
    let dir = std::path::Path::new(&state.settings.data_dir).join(&rel_dir);
    tokio::fs::create_dir_all(&dir).await?;
    let tmp = dir.join(format!(".tmp-{id}"));
    let final_path = dir.join(&id);
    let quota = config_i64(&prim.storage, "quota_bytes", BLOB_BYTES_DEFAULT);
    let current: i64 = sqlx::query_scalar(
        "SELECT COALESCE(sum(size),0)::bigint FROM blob_object WHERE project_id = $1",
    )
    .bind(&project.id)
    .fetch_one(&state.db)
    .await?;

    let mut file = tokio::fs::File::create(&tmp).await?;
    let mut stream = body.into_data_stream();
    let mut leading: Vec<u8> = Vec::new();
    let mut size: i64 = 0;
    let result: SResult<()> = async {
        use futures::StreamExt;
        use tokio::io::AsyncWriteExt;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(ServiceError::internal)?;
            if leading.len() < 8 {
                let need = 8 - leading.len();
                leading.extend_from_slice(&chunk[..chunk.len().min(need)]);
            }
            size += chunk.len() as i64;
            if current + size > quota {
                return Err(ServiceError::quota("blob_bytes", current, quota));
            }
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
        reject_executable(&content_type, &leading)?;
        Ok(())
    }
    .await;
    if let Err(e) = result {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e);
    }
    tokio::fs::rename(&tmp, &final_path).await?;

    let key = format!("{visibility}/{}", runway_core::slugify::token_hex(16));
    let rel_path = format!("{rel_dir}/{id}");
    let name = sanitize_name(name.as_deref());
    let inserted = sqlx::query(
        "INSERT INTO blob_object (id, project_id, key, name, content_type, size, path)
         VALUES ($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(&id)
    .bind(&project.id)
    .bind(&key)
    .bind(&name)
    .bind(&content_type)
    .bind(size)
    .bind(&rel_path)
    .execute(&state.db)
    .await;
    if let Err(e) = inserted {
        let _ = tokio::fs::remove_file(&final_path).await;
        return Err(e.into());
    }

    let host = raw_host.trim();
    let url = if host.is_empty() {
        format!("/_runway/blob/{key}")
    } else {
        format!("{}://{host}/_runway/blob/{key}", state.settings.url_scheme)
    };
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "key": key,
            "url": url,
            "size": size,
            "contentType": content_type,
        })),
    )
        .into_response())
}

/// `PUT /_runway/blob?visibility=public|private` — upload bytes; the server
/// assigns the unguessable key. Defaults to private.
pub(crate) async fn blob_upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BlobUploadQuery>,
    body: Body,
) -> SResult<Response> {
    let visibility = q.visibility.or_else(|| {
        q.public.map(|public| {
            if public {
                "public".into()
            } else {
                "private".into()
            }
        })
    });
    blob_upload_inner(state, headers, visibility, q.name, body).await
}

/// `PUT /_runway/blob/public` or `/private` — path-shaped spelling of the
/// upload endpoint. Other PUT keys are rejected: keys are server-assigned.
pub(crate) async fn blob_upload_path(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(visibility): Path<String>,
    Query(q): Query<BlobUploadQuery>,
    body: Body,
) -> SResult<Response> {
    if visibility != "public" && visibility != "private" {
        return Err(ServiceError::bad_request(
            "blob keys are server-assigned; PUT /_runway/blob/public or /private",
        ));
    }
    blob_upload_inner(state, headers, Some(visibility), q.name, body).await
}

/// `GET /_runway/blob/{key}` — public objects are unauthenticated (the
/// unguessable key is the read credential); private objects require `rk_`.
pub(crate) async fn blob_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> SResult<Response> {
    let (project, _, _) = active_project(&state, &headers, "blob").await?;
    if !key.starts_with("public/") && !key.starts_with("private/") {
        return Err(ServiceError::not_found());
    }
    let object: Option<BlobObject> =
        sqlx::query_as("SELECT * FROM blob_object WHERE project_id = $1 AND key = $2")
            .bind(&project.id)
            .bind(&key)
            .fetch_optional(&state.db)
            .await?;
    let Some(object) = object else {
        return Err(ServiceError::not_found());
    };

    let public = key.starts_with("public/");
    if public {
        let ip = client_ip(&headers);
        check_rate(
            &state,
            &format!("blob-get:{}:{ip}", project.id),
            BLOB_GETS_PER_HOUR,
        )?;
    } else {
        // Private existence must not leak: every authentication failure is 404.
        let Ok(token) = authenticate(&state, &headers, &project.id).await else {
            return Err(ServiceError::not_found());
        };
        if token.kind != KIND_SECRET {
            return Err(ServiceError::not_found());
        }
    }

    let path = std::path::Path::new(&state.settings.data_dir).join(&object.path);
    let file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(ServiceError::not_found()),
        Err(e) => return Err(e.into()),
    };
    let stream = tokio_util::io::ReaderStream::new(file);
    let mut res = Body::from_stream(stream).into_response();
    let downloadable = blocked_content_type(&object.content_type);
    let ct = if downloadable {
        "application/octet-stream"
    } else {
        object.content_type.as_str()
    };
    if let Ok(v) = HeaderValue::from_str(ct) {
        res.headers_mut().insert(CONTENT_TYPE, v);
    }
    harden(&mut res);
    if downloadable {
        res.headers_mut()
            .insert(CONTENT_DISPOSITION, HeaderValue::from_static("attachment"));
    }
    res.headers_mut().insert(
        CACHE_CONTROL,
        HeaderValue::from_static(if public {
            "public, max-age=3600"
        } else {
            "private, no-store"
        }),
    );
    Ok(res)
}

/// `DELETE /_runway/blob/{key}` — secret-only, idempotent.
pub(crate) async fn blob_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(key): Path<String>,
) -> SResult<Response> {
    let (project, _, _) = active_project(&state, &headers, "blob").await?;
    let token = authenticate(&state, &headers, &project.id).await?;
    require_secret(&token)?;
    delete_object_files(&state, &project.id, "key", &key).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Delete every blob row matched by `column` = `value`, removing files.
/// Used by the data plane (by key) and management API (by id); missing
/// rows are fine — deletes are idempotent.
pub(crate) async fn delete_object_files(
    state: &AppState,
    project_id: &str,
    column: &str,
    value: &str,
) -> SResult<u64> {
    // Column is internal-only (never user input): callers pass "key" or "id".
    let sql = match column {
        "key" => "DELETE FROM blob_object WHERE project_id = $1 AND key = $2 RETURNING path",
        "id" => "DELETE FROM blob_object WHERE project_id = $1 AND id = $2 RETURNING path",
        _ => return Err(ServiceError::internal("invalid blob delete column")),
    };
    let paths: Vec<(String,)> = sqlx::query_as(sql)
        .bind(project_id)
        .bind(value)
        .fetch_all(&state.db)
        .await?;
    for (rel,) in &paths {
        let path = std::path::Path::new(&state.settings.data_dir).join(rel);
        let _ = tokio::fs::remove_file(&path).await;
    }
    Ok(paths.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kv_key_validation() {
        assert!(validate_kv_key("public/guestbook").is_ok());
        assert!(validate_kv_key("public/unicode-é").is_ok());
        assert!(validate_kv_key("").is_err());
        assert!(validate_kv_key("/public/x").is_err());
        assert!(validate_kv_key("public/../private").is_err());
        assert!(validate_kv_key("public/bad key").is_err());
    }

    #[test]
    fn executable_detection() {
        assert!(blocked_content_type("text/html"));
        assert!(blocked_content_type("application/javascript"));
        assert!(blocked_content_type("application/x-msdownload"));
        assert!(!blocked_content_type("image/png"));
        assert!(blocked_magic(b"MZ\0\0"));
        assert!(blocked_magic(b"\x7fELF\0"));
        assert!(blocked_magic(b"#!/bin/sh\n"));
        assert!(blocked_magic(&[0xca, 0xfe, 0xba, 0xbe]));
        assert!(!blocked_magic(b"\x89PNG\r\n"));
    }

    #[test]
    fn object_name_is_display_only() {
        assert_eq!(
            sanitize_name(Some("../avatars/me.png")),
            Some("me.png".into())
        );
        assert_eq!(sanitize_name(Some("..\\evil\\x.png")), Some("x.png".into()));
        assert_eq!(sanitize_name(Some("")), None);
    }
}
