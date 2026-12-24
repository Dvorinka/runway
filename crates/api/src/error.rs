//! API error type — maps domain errors to HTTP responses.

use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

pub struct ApiError {
    pub status: StatusCode,
    pub message: String,
    pub code: &'static str,
    /// Extra top-level fields merged into the JSON body (quota shape).
    pub extra: Option<Value>,
    /// Destructive-change dependents for `409 requires_confirmation`.
    pub affected: Option<Vec<Value>>,
    pub retry_after: Option<u64>,
}

impl ApiError {
    fn new(status: StatusCode, message: String, code: &'static str) -> Self {
        Self {
            status,
            message,
            code,
            extra: None,
            affected: None,
            retry_after: None,
        }
    }
    pub fn internal(e: impl std::fmt::Display) -> Self {
        tracing::error!(error = %e, "internal error");
        // Reported to Rustrak; a no-op when SENTRY_DSN is unset.
        sentry::capture_message(&format!("{e}"), sentry::Level::Error);
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal server error".into(),
            "internal_error",
        )
    }
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, msg.into(), "bad_request")
    }
    pub fn unauthorized(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, msg.into(), "unauthorized")
    }
    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, msg.into(), "forbidden")
    }
    pub fn not_found(what: impl Into<String>) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            format!("{} not found", what.into()),
            "not_found",
        )
    }
    pub fn conflict(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, msg.into(), "conflict")
    }
    pub fn rate_limited(msg: impl Into<String>, retry_after: u64) -> Self {
        let mut e = Self::new(StatusCode::TOO_MANY_REQUESTS, msg.into(), "rate_limited");
        e.retry_after = Some(retry_after);
        e
    }
    /// Destructive-change gate: the caller must acknowledge the dependent
    /// resources and retry with `?confirm=true`.
    pub fn requires_confirmation(msg: impl Into<String>, affected: Vec<Value>) -> Self {
        let mut e = Self::new(StatusCode::CONFLICT, msg.into(), "requires_confirmation");
        e.affected = Some(affected);
        e
    }
    /// Structured quota rejection: Lakebed-compatible shape plus Retry-After.
    #[allow(clippy::too_many_arguments)]
    pub fn quota_exceeded(
        bucket: &str,
        current: i64,
        limit: i64,
        reset_at: impl Into<String>,
        retry_after: u64,
        suggestion: impl Into<String>,
    ) -> Self {
        let mut e = Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            format!("quota exceeded for {bucket}"),
            "quota_exceeded",
        );
        e.extra = Some(json!({
            "bucket": bucket,
            "current": current,
            "limit": limit,
            "resetAt": reset_at.into(),
            "retryAfterSeconds": retry_after,
            "suggestion": suggestion.into(),
        }));
        e.retry_after = Some(retry_after);
        e
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = serde_json::Map::new();
        body.insert("error".into(), json!(self.message));
        body.insert("code".into(), json!(self.code));
        if let Some(extra) = self.extra {
            if let Some(obj) = extra.as_object() {
                for (k, v) in obj {
                    body.insert(k.clone(), v.clone());
                }
            }
        }
        if let Some(affected) = self.affected {
            body.insert("affected".into(), json!(affected));
        }
        let mut res = (self.status, Json(Value::Object(body))).into_response();
        if let Some(secs) = self.retry_after {
            if let Ok(v) = HeaderValue::from_str(&secs.to_string()) {
                res.headers_mut().insert("retry-after", v);
            }
        }
        res
    }
}

impl From<runway_core::Error> for ApiError {
    fn from(e: runway_core::Error) -> Self {
        use runway_core::Error::*;
        match e {
            NotFound(m) => ApiError::not_found(m),
            Validation(m) | BadRequest(m) => ApiError::bad_request(m),
            Unauthorized(m) => ApiError::unauthorized(m),
            Forbidden(m) => ApiError::forbidden(m),
            Conflict(m) => ApiError::conflict(m),
            other => ApiError::internal(other),
        }
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        ApiError::internal(e)
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        if let sqlx::Error::Database(db_err) = &e {
            if db_err.is_unique_violation() {
                return ApiError::conflict("resource already exists");
            }
        }
        ApiError::internal(e)
    }
}

pub type ApiResult<T> = std::result::Result<T, ApiError>;
