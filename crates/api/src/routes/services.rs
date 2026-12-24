//! Project-scoped managed services — enable/disable/rotate/browse for blob & kv.
//! Auth: member+ for reads, creator+ for writes (same as other project mutations).

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use runway_core::models::{BlobObject, Project, Storage};
use runway_core::service::{ensure_pair, rotate_pair};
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
    let project = accessible_project(&state, user.user.id, &id).await?;
    Ok(Json(services_value(&state, &project.id).await?).into_response())
}

pub(crate) async fn services_value(state: &AppState, project_id: &str) -> ApiResult<Value> {
    let rows: Vec<Storage> = linked_primitives(state, project_id, None).await?;
    let tokens: Vec<String> = sqlx::query_scalar(
        "SELECT kind FROM service_token
         WHERE project_id = $1 AND revoked_at IS NULL ORDER BY kind DESC",
    )
    .bind(project_id)
    .fetch_all(&state.db)
    .await?;

    let mut services = Vec::new();
    for storage in rows {
        let (count_key, sql) = if storage.r#type == "kv" {
            (
                "keys",
                "SELECT count(*)::bigint, COALESCE(sum(octet_length(value)),0)::bigint
                 FROM kv_entry WHERE project_id = $1",
            )
        } else {
            (
                "objects",
                "SELECT count(*)::bigint, COALESCE(sum(size),0)::bigint
                 FROM blob_object WHERE project_id = $1",
            )
        };
        let (count, bytes): (i64, i64) = sqlx::query_as(sql)
            .bind(project_id)
            .fetch_one(&state.db)
            .await?;
        services.push(json!({
            "kind": storage.r#type,
            "status": storage.status,
            "managed": storage.config["managed"].as_bool().unwrap_or(false),
            "usage": { count_key: count, "bytes": bytes },
            "tokens": tokens,
        }));
    }
    Ok(json!({ "services": services }))
}

/// Blob/KV storage rows linked to the project, any status.
async fn linked_primitives(
    state: &AppState,
    project_id: &str,
    kind: Option<&str>,
) -> ApiResult<Vec<Storage>> {
    Ok(sqlx::query_as(
        "SELECT s.* FROM storage_project sp
         JOIN storage s ON s.id = sp.storage_id
         WHERE sp.project_id = $1 AND s.type IN ('blob', 'kv')
           AND ($2::text IS NULL OR s.type = $2)
         ORDER BY s.created_at",
    )
    .bind(project_id)
    .bind(kind)
    .fetch_all(&state.db)
    .await?)
}

async fn audit(
    state: &AppState,
    user_id: i64,
    project: &Project,
    action: &'static str,
    resource: (&'static str, String),
) {
    let mut a = runway_core::audit::Audit::new(action);
    a.user_id = Some(user_id);
    a.team_id = Some(project.team_id.clone());
    a.project_id = Some(project.id.clone());
    a.resource_type = Some(resource.0);
    a.resource_id = Some(resource.1);
    runway_core::audit::log(&state.db, a).await;
}

/// `/_runway/` routers exist only while a primitive is active, so enabling
/// or disabling one has to rewrite the project's edge config right away.
async fn refresh_edge(state: &AppState, project: &Project) -> ApiResult<()> {
    runway_core::traefik::update_project_config(&state.db, project, &state.settings, &[])
        .await
        .map_err(ApiError::from)
}

/// `POST /api/v1/projects/{id}/services/{blob|kv}` — enable a managed primitive.
/// Idempotent: a disabled primitive comes back with its data.
pub async fn enable_service(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, kind)): Path<(String, String)>,
) -> ApiResult<Response> {
    let project = accessible_project_writer(&state, user.user.id, &id).await?;
    if !is_primitive_kind(&kind) {
        return Err(ApiError::bad_request("kind must be blob or kv"));
    }

    let mut tx = state.db.begin().await?;
    // Two concurrent enables must not create two rows for one primitive.
    sqlx::query("SELECT 1 FROM project WHERE id = $1 FOR UPDATE")
        .bind(&project.id)
        .execute(&mut *tx)
        .await?;
    let revived = sqlx::query(
        "UPDATE storage s SET status = 'active', updated_at = now()
         FROM storage_project sp
         WHERE sp.storage_id = s.id AND sp.project_id = $1 AND s.type = $2",
    )
    .bind(&project.id)
    .bind(&kind)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if revived == 0 {
        let storage_id = token_hex(16);
        sqlx::query(
            "INSERT INTO storage (id, name, type, status, config, team_id, created_by_user_id)
             VALUES ($1,$2,$3,'active',$4,$5,$6)",
        )
        .bind(&storage_id)
        .bind(format!(
            "{}-{kind}",
            &project.id[..16.min(project.id.len())]
        ))
        .bind(&kind)
        .bind(json!({ "managed": true, "engine": "postgres" }))
        .bind(&project.team_id)
        .bind(user.user.id)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO storage_project (id, storage_id, project_id) VALUES ($1,$2,$3)")
            .bind(token_hex(16))
            .bind(&storage_id)
            .bind(&project.id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    ensure_pair(&state.db, &state.crypto, &project.id).await?;
    refresh_edge(&state, &project).await?;

    audit(
        &state,
        user.user.id,
        &project,
        "service.enable",
        ("service", kind.clone()),
    )
    .await;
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
    let rows = linked_primitives(&state, &project.id, Some(&kind)).await?;
    if rows.is_empty() {
        return Err(ApiError::not_found("service"));
    }
    let ids: Vec<String> = rows.into_iter().map(|s| s.id).collect();
    let purge = q.purge.unwrap_or(false);

    if purge {
        let mut tx = state.db.begin().await?;
        let mut files: Vec<String> = Vec::new();
        if kind == "blob" {
            files =
                sqlx::query_scalar("DELETE FROM blob_object WHERE project_id = $1 RETURNING path")
                    .bind(&project.id)
                    .fetch_all(&mut *tx)
                    .await?;
        } else {
            sqlx::query("DELETE FROM kv_entry WHERE project_id = $1")
                .bind(&project.id)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("DELETE FROM storage_project WHERE storage_id = ANY($1)")
            .bind(&ids)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM storage WHERE id = ANY($1)")
            .bind(&ids)
            .execute(&mut *tx)
            .await?;
        // The token pair is shared by both primitives: it goes only with
        // the last one.
        sqlx::query(
            "DELETE FROM service_token WHERE project_id = $1 AND NOT EXISTS (
               SELECT 1 FROM storage_project sp JOIN storage s ON s.id = sp.storage_id
               WHERE sp.project_id = $1 AND s.type IN ('blob', 'kv'))",
        )
        .bind(&project.id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        for rel in files {
            remove_blob_file(&state, &rel).await;
        }
    } else {
        sqlx::query("UPDATE storage SET status = 'deleted', updated_at = now() WHERE id = ANY($1)")
            .bind(&ids)
            .execute(&state.db)
            .await?;
    }
    refresh_edge(&state, &project).await?;

    let action = if purge {
        "service.purge"
    } else {
        "service.disable"
    };
    audit(&state, user.user.id, &project, action, ("service", kind)).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `POST /api/v1/projects/{id}/services/{blob|kv}/rotate` — rotate token pair.
/// The secret is returned once; `rkp_` rotation is immediate (per-request lookup).
pub async fn rotate_service_token(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, _kind)): Path<(String, String)>,
) -> ApiResult<Response> {
    Ok(Json(rotate(&state, user.user.id, &id).await?).into_response())
}

pub(crate) async fn rotate(state: &AppState, user_id: i64, project_id: &str) -> ApiResult<Value> {
    let project = accessible_project_writer(state, user_id, project_id).await?;
    if linked_primitives(state, &project.id, None)
        .await?
        .is_empty()
    {
        return Err(ApiError::not_found("service"));
    }
    let material = rotate_pair(&state.db, &state.crypto, &project.id).await?;
    audit(
        state,
        user_id,
        &project,
        "service.rotate",
        ("service", "token".into()),
    )
    .await;
    Ok(json!({
        "ok": true,
        "secret": material.secret,
        "publishable": material.publishable,
        "note": "store the secret now; it will not be shown again. \
                 Redeploy so running deployments pick it up",
    }))
}

#[derive(Deserialize)]
pub struct BrowseQuery {
    pub prefix: Option<String>,
    pub limit: Option<i64>,
}

/// `GET /api/v1/projects/{id}/services/blob/objects` — object browser (moderation).
pub async fn list_blob_objects(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<BrowseQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    Ok(Json(blob_objects_value(&state, &project.id, q).await?).into_response())
}

pub(crate) async fn blob_objects_value(
    state: &AppState,
    project_id: &str,
    q: BrowseQuery,
) -> ApiResult<Value> {
    let rows: Vec<BlobObject> = sqlx::query_as(
        "SELECT * FROM blob_object WHERE project_id = $1 AND starts_with(key, $2)
         ORDER BY created_at DESC LIMIT $3",
    )
    .bind(project_id)
    .bind(q.prefix.unwrap_or_default())
    .bind(q.limit.unwrap_or(100).clamp(1, 500))
    .fetch_all(&state.db)
    .await?;
    Ok(json!({
        "count": rows.len(),
        "objects": rows
            .iter()
            .map(|o| json!({
                "id": o.id, "key": o.key, "name": o.name, "content_type": o.content_type,
                "size": o.size, "created_at": o.created_at,
            }))
            .collect::<Vec<_>>(),
    }))
}

/// `DELETE /api/v1/projects/{id}/services/blob/objects/{id}` — owner delete any object.
pub async fn delete_blob_object(
    user: AuthUser,
    State(state): State<AppState>,
    Path((id, object_id)): Path<(String, String)>,
) -> ApiResult<Response> {
    delete_object(&state, user.user.id, &id, &object_id).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub(crate) async fn delete_object(
    state: &AppState,
    user_id: i64,
    project_id: &str,
    object_id: &str,
) -> ApiResult<()> {
    let project = accessible_project_writer(state, user_id, project_id).await?;
    let path: Option<String> = sqlx::query_scalar(
        "DELETE FROM blob_object WHERE project_id = $1 AND id = $2 RETURNING path",
    )
    .bind(&project.id)
    .bind(object_id)
    .fetch_optional(&state.db)
    .await?;
    let path = path.ok_or_else(|| ApiError::not_found("blob object"))?;
    remove_blob_file(state, &path).await;
    audit(
        state,
        user_id,
        &project,
        "service.blob.delete",
        ("blob_object", object_id.to_string()),
    )
    .await;
    Ok(())
}

/// The row is already gone, so a failure here only leaks disk space.
async fn remove_blob_file(state: &AppState, rel: &str) {
    let path = std::path::Path::new(&state.settings.data_dir).join(rel);
    if let Err(e) = tokio::fs::remove_file(&path).await {
        if e.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(path = %path.display(), error = %e, "blob file not removed");
        }
    }
}

/// `GET /api/v1/projects/{id}/services/kv/entries` — KV browser for dashboard/CLI.
pub async fn list_kv_entries(
    user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<BrowseQuery>,
) -> ApiResult<Response> {
    let project = accessible_project(&state, user.user.id, &id).await?;
    Ok(Json(kv_entries_value(&state, &project.id, q).await?).into_response())
}

pub(crate) async fn kv_entries_value(
    state: &AppState,
    project_id: &str,
    q: BrowseQuery,
) -> ApiResult<Value> {
    let rows: Vec<(String, i64, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT key, octet_length(value)::bigint, content_type, updated_at FROM kv_entry
         WHERE project_id = $1 AND starts_with(key, $2) ORDER BY key LIMIT $3",
    )
    .bind(project_id)
    .bind(q.prefix.unwrap_or_default())
    .bind(q.limit.unwrap_or(100).clamp(1, 500))
    .fetch_all(&state.db)
    .await?;
    Ok(json!({
        "count": rows.len(),
        "entries": rows
            .into_iter()
            .map(|(key, size, content_type, updated_at)| {
                json!({ "key": key, "size": size, "contentType": content_type, "updatedAt": updated_at })
            })
            .collect::<Vec<_>>(),
    }))
}
