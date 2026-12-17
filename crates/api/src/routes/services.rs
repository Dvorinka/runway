//! Project-scoped managed services — enable/disable/rotate/browse for blob & kv.
//! Auth: member+ for reads, creator+ for writes (same as other project mutations).

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::models::{BlobObject, Storage};
use runway_core::service::{ensure_pair, rotate_pair, KIND_PUBLISHABLE, KIND_SECRET};
use runway_core::slugify::token_hex;

use crate::auth::AuthUser;
use crate::error::{ApiError, ApiResult};
use crate::routes::projects::{accessible_project, accessible_project_writer};
use crate::state::AppState;

fn is_primitive_kind(kind: &str) -> bool {
    matches!(kind, "blob" | "kv")
}

/// `GET /api/v1/projects/{id}/services` — primitives + usage + token kinds.
pub async fn list_services(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let _project = accessible_project(&state, user.user.id, &id).await?;
    let rows: Vec<Storage> = sqlx::query_as(
        "SELECT s.* FROM storage_project sp
         JOIN storage s ON s.id = sp.storage_id
         WHERE sp.project_id = $1 AND s.type IN ('blob', 'kv')
         ORDER BY s.created_at",
    )
    .bind(&id)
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
                .bind(&id)
                .fetch_one(&state.db)
                .await?;
                (
                    json!({ "keys": keys, "bytes": bytes }),
                    live_token_kinds(&state, &id).await,
                )
            }
            "blob" => {
                let (objects, bytes): (i64, i64) = sqlx::query_as(
                    "SELECT count(*)::bigint, COALESCE(sum(size),0)::bigint
                     FROM blob_object WHERE project_id = $1",
                )
                .bind(&id)
                .fetch_one(&state.db)
                .await?;
                (
                    json!({ "objects": objects, "bytes": bytes }),
                    live_token_kinds(&state, &id).await,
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

    Ok(Json(json!({ "services": services })).into_response())
}

pub(crate) async fn live_token_kinds(state: &AppState, project_id: &str) -> Vec<String> {
    let mut out = Vec::new();
    for kind in [KIND_SECRET, KIND_PUBLISHABLE] {
        let has: Option<bool> = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM service_token
             WHERE project_id = $1 AND kind = $2 AND revoked_at IS NULL)",
        )
        .bind(project_id)
        .bind(kind)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten();
        if has == Some(true) {
            out.push(kind.to_string());
        }
    }
    out
}

async fn project_team(state: &AppState, project_id: &str) -> Option<String> {
    sqlx::query_scalar("SELECT team_id FROM project WHERE id = $1")
        .bind(project_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten()
}

#[derive(Deserialize)]
pub struct EnableService {
    /// Restrict to these environment ids; null = all (v1 ignores env scoping).
    pub environment_ids: Option<Vec<String>>,
}

/// `POST /api/v1/projects/{id}/services/{blob|kv}` — enable a managed primitive.
pub async fn enable_service(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, kind)): Path<(String, String)>,
    Json(_body): Json<EnableService>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    if !is_primitive_kind(&kind) {
        return Err(ApiError::bad_request("kind must be blob or kv"));
    }

    // Idempotent: reactivate an existing row, otherwise create storage + link + tokens.
    let existing: Option<Storage> = sqlx::query_as(
        "SELECT s.* FROM storage_project sp
         JOIN storage s ON s.id = sp.storage_id
         WHERE sp.project_id = $1 AND s.type = $2",
    )
    .bind(&id)
    .bind(&kind)
    .fetch_optional(&state.db)
    .await?;

    match existing {
        Some(storage) => {
            if storage.status != "active" {
                sqlx::query(
                    "UPDATE storage SET status = 'active', updated_at = now() WHERE id = $1",
                )
                .bind(&storage.id)
                .execute(&state.db)
                .await
                .map_err(ApiError::from)?;
            }
            ensure_pair(&state.db, &state.crypto, &id)
                .await
                .map_err(ApiError::from)?;
        }
        None => {
            let name = format!("{}-{}", &id[..16], kind);
            let storage_id = token_hex(16);
            sqlx::query(
                "INSERT INTO storage (id, name, type, status, config, team_id, created_by_user_id)
                 VALUES ($1,$2,$3,'active',$4,$5,$6)",
            )
            .bind(&storage_id)
            .bind(&name)
            .bind(&kind)
            .bind(json!({ "managed": true, "engine": "postgres" }))
            .bind(&project.team_id)
            .bind(user.user.id)
            .execute(&state.db)
            .await
            .map_err(ApiError::from)?;
            let env_ids: Option<Value> = None; // v1 ignores env scoping
            sqlx::query(
                "INSERT INTO storage_project (id, storage_id, project_id, environment_ids)
                 VALUES ($1,$2,$3,$4)
                 ON CONFLICT (storage_id, project_id) DO UPDATE SET
                   environment_ids = EXCLUDED.environment_ids, updated_at = now()",
            )
            .bind(token_hex(16))
            .bind(&storage_id)
            .bind(&id)
            .bind(&env_ids)
            .execute(&state.db)
            .await
            .map_err(ApiError::from)?;
            ensure_pair(&state.db, &state.crypto, &id)
                .await
                .map_err(ApiError::from)?;
        }
    }

    let mut a = runway_core::audit::Audit::new("service.enable");
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(id.clone());
    a.resource_type = Some("service");
    a.resource_id = Some(kind.clone());
    runway_core::audit::log(&state.db, a).await;

    Ok(Json(json!({ "ok": true, "kind": kind })).into_response())
}

#[derive(Deserialize)]
pub struct DisableQuery {
    pub purge: Option<bool>,
}

/// `DELETE /api/v1/projects/{id}/services/{blob|kv}` — disable; `?purge=true`
/// deletes rows + files. Data is retained by default.
pub async fn disable_service(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, kind)): Path<(String, String)>,
    Query(q): Query<DisableQuery>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    if !is_primitive_kind(&kind) {
        return Err(ApiError::bad_request("kind must be blob or kv"));
    }

    let rows: Vec<Storage> = sqlx::query_as(
        "SELECT s.* FROM storage_project sp
         JOIN storage s ON s.id = sp.storage_id
         WHERE sp.project_id = $1 AND s.type = $2",
    )
    .bind(&id)
    .bind(&kind)
    .fetch_all(&state.db)
    .await?;

    if rows.is_empty() {
        return Err(ApiError::not_found("service"));
    }

    if q.purge.unwrap_or(false) {
        for storage in rows {
            match storage.r#type.as_str() {
                "blob" => {
                    let paths: Vec<(String,)> = sqlx::query_as(
                        "DELETE FROM blob_object WHERE project_id = $1 RETURNING path",
                    )
                    .bind(&id)
                    .fetch_all(&state.db)
                    .await
                    .map_err(ApiError::from)?;
                    for (rel,) in &paths {
                        let path = std::path::Path::new(&state.settings.data_dir).join(rel);
                        let _ = tokio::fs::remove_file(&path).await;
                    }
                }
                "kv" => {
                    sqlx::query("DELETE FROM kv_entry WHERE project_id = $1")
                        .bind(&id)
                        .execute(&state.db)
                        .await
                        .map_err(ApiError::from)?;
                }
                _ => {}
            }
            sqlx::query("DELETE FROM storage_project WHERE storage_id = $1 AND project_id = $2")
                .bind(&storage.id)
                .bind(&id)
                .execute(&state.db)
                .await
                .map_err(ApiError::from)?;
            sqlx::query("DELETE FROM storage WHERE id = $1")
                .bind(&storage.id)
                .execute(&state.db)
                .await
                .map_err(ApiError::from)?;
        }
        sqlx::query("DELETE FROM service_token WHERE project_id = $1 AND kind = $2")
            .bind(&id)
            .bind(KIND_SECRET)
            .execute(&state.db)
            .await
            .ok();
        sqlx::query("DELETE FROM service_token WHERE project_id = $1 AND kind = $2")
            .bind(&id)
            .bind(KIND_PUBLISHABLE)
            .execute(&state.db)
            .await
            .ok();
    } else {
        for storage in &rows {
            sqlx::query("UPDATE storage SET status = 'deleted', updated_at = now() WHERE id = $1")
                .bind(&storage.id)
                .execute(&state.db)
                .await
                .map_err(ApiError::from)?;
        }
    }

    let mut a = runway_core::audit::Audit::new(if q.purge.unwrap_or(false) {
        "service.purge"
    } else {
        "service.disable"
    });
    a.user_id = Some(user.user.id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(id.clone());
    a.resource_type = Some("service");
    a.resource_id = Some(kind);
    runway_core::audit::log(&state.db, a).await;

    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `POST /api/v1/projects/{id}/services/{blob|kv}/rotate` — rotate token pair.
/// The secret is returned once; `rkp_` rotation is immediate (per-request lookup).
pub async fn rotate_service_token(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, _kind)): Path<(String, String)>,
) -> ApiResult<Response> {
    let _project = accessible_project_writer(&state, user.user.id, &id).await?;
    let material = rotate_pair(&state.db, &state.crypto, &id)
        .await
        .map_err(ApiError::from)?;

    let mut a = runway_core::audit::Audit::new("service.rotate");
    a.user_id = Some(user.user.id);
    a.team_id = project_team(&state, &id).await;
    a.project_id = Some(id.clone());
    a.resource_type = Some("service");
    a.resource_id = Some("token".to_string());
    runway_core::audit::log(&state.db, a).await;

    // Secret shown once — the publishable rotates immediately on next request.
    Ok(Json(json!({
        "ok": true,
        "secret": material.secret,
        "publishable": material.publishable,
        "note": "store the secret now; it will not be shown again",
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct ObjectListQuery {
    pub prefix: Option<String>,
    pub limit: Option<i64>,
}

/// `GET /api/v1/projects/{id}/services/blob/objects` — object browser (moderation).
pub async fn list_blob_objects(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<ObjectListQuery>,
) -> ApiResult<Response> {
    let _project = accessible_project(&state, user.user.id, &id).await?;
    let has_prefix = q.prefix.is_some();
    let prefix = q.prefix.unwrap_or_default();
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let rows: Vec<BlobObject> = if has_prefix {
        sqlx::query_as(
            "SELECT * FROM blob_object WHERE project_id = $1 AND key LIKE $2
             ORDER BY created_at DESC LIMIT $3",
        )
        .bind(&id)
        .bind(format!("{prefix}%"))
        .bind(limit)
        .fetch_all(&state.db)
        .await
        .map_err(ApiError::from)?
    } else {
        sqlx::query_as(
            "SELECT * FROM blob_object WHERE project_id = $1
             ORDER BY created_at DESC LIMIT $2",
        )
        .bind(&id)
        .bind(limit)
        .fetch_all(&state.db)
        .await
        .map_err(ApiError::from)?
    };
    Ok(Json(json!({
        "objects": rows
            .iter()
            .map(|o| json!({
                "id": o.id, "key": o.key, "name": o.name, "content_type": o.content_type,
                "size": o.size, "created_at": o.created_at,
            }))
            .collect::<Vec<_>>(),
        "count": rows.len(),
    }))
    .into_response())
}

/// `DELETE /api/v1/projects/{id}/services/blob/objects/{id}` — owner delete any object.
pub async fn delete_blob_object(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, object_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    let _project = accessible_project_writer(&state, user.user.id, &id).await?;
    let paths: Vec<(String,)> =
        sqlx::query_as("DELETE FROM blob_object WHERE project_id = $1 AND id = $2 RETURNING path")
            .bind(&id)
            .bind(&object_id)
            .fetch_all(&state.db)
            .await
            .map_err(ApiError::from)?;
    for (rel,) in &paths {
        let path = std::path::Path::new(&state.settings.data_dir).join(rel);
        let _ = tokio::fs::remove_file(&path).await;
    }
    let mut a = runway_core::audit::Audit::new("service.blob.delete");
    a.user_id = Some(user.user.id);
    a.team_id = project_team(&state, &id).await;
    a.project_id = Some(id.clone());
    a.resource_type = Some("blob_object");
    a.resource_id = Some(object_id);
    runway_core::audit::log(&state.db, a).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
pub struct KvEntryListQuery {
    pub prefix: Option<String>,
    pub limit: Option<i64>,
}

/// `GET /api/v1/projects/{id}/services/kv/entries` — KV browser for dashboard/CLI.
pub async fn list_kv_entries(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<KvEntryListQuery>,
) -> ApiResult<Response> {
    let _project = accessible_project(&state, user.user.id, &id).await?;
    let has_prefix = q.prefix.is_some();
    let prefix = q.prefix.unwrap_or_default();
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let rows: Vec<(String, i64, String, chrono::DateTime<chrono::Utc>)> = if has_prefix {
        sqlx::query_as(
            "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
             WHERE project_id = $1 AND key LIKE $2 ORDER BY key LIMIT $3",
        )
        .bind(&id)
        .bind(format!("{prefix}%"))
        .bind(limit)
        .fetch_all(&state.db)
        .await
        .map_err(ApiError::from)?
    } else {
        sqlx::query_as(
            "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
             WHERE project_id = $1 ORDER BY key LIMIT $2",
        )
        .bind(&id)
        .bind(limit)
        .fetch_all(&state.db)
        .await
        .map_err(ApiError::from)?
    };
    let count = rows.len();
    Ok(Json(json!({
        "entries": rows
            .into_iter()
            .map(|(key, size, content_type, updated_at)| {
                json!({ "key": key, "size": size, "contentType": content_type, "updatedAt": updated_at })
            })
            .collect::<Vec<_>>(),
        "count": count,
    }))
    .into_response())
}
