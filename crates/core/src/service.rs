//! Managed service-plane credentials (`rk_`/`rkp_`).
//!
//! Raw secret tokens must be recoverable for deploy-time env injection, so
//! rows carry AES-GCM ciphertext as well as the sha256 hash used for request
//! authentication. Rotation revokes the live pair and mints a replacement.

use base64::Engine;
use sqlx::PgPool;

use crate::crypto::{sha256_hex, Crypto};
use crate::error::{Error, Result};
use crate::models::ServiceToken;
use crate::slugify::token_hex;

pub const KIND_SECRET: &str = "secret";
pub const KIND_PUBLISHABLE: &str = "publishable";

#[derive(Debug, Clone)]
pub struct ServiceTokenMaterial {
    pub secret: String,
    pub publishable: String,
}

fn raw_token(kind: &str) -> String {
    let mut bytes = [0u8; 16];
    rand::fill(&mut bytes);
    let suffix = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
    match kind {
        KIND_SECRET => format!("rk_{suffix}"),
        _ => format!("rkp_{suffix}"),
    }
}

pub fn token_hash(raw: &str) -> String {
    sha256_hex(raw)
}

async fn live_token(db: &PgPool, project_id: &str, kind: &str) -> Result<Option<ServiceToken>> {
    Ok(sqlx::query_as(
        "SELECT * FROM service_token
         WHERE project_id = $1 AND kind = $2 AND revoked_at IS NULL
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(project_id)
    .bind(kind)
    .fetch_optional(db)
    .await?)
}

async fn insert_token(db: &PgPool, crypto: &Crypto, project_id: &str, kind: &str) -> Result<()> {
    let raw = raw_token(kind);
    sqlx::query(
        "INSERT INTO service_token (id, project_id, kind, token_enc, token_hash)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (project_id, kind) WHERE revoked_at IS NULL DO NOTHING",
    )
    .bind(token_hex(16))
    .bind(project_id)
    .bind(kind)
    .bind(crypto.encrypt(&raw)?)
    .bind(token_hash(&raw))
    .execute(db)
    .await?;
    Ok(())
}

async fn decrypt_live(
    db: &PgPool,
    crypto: &Crypto,
    project_id: &str,
    kind: &str,
) -> Result<String> {
    let row = live_token(db, project_id, kind)
        .await?
        .ok_or_else(|| Error::Other(anyhow::anyhow!("live {kind} service token missing")))?;
    crypto.decrypt(&row.token_enc)
}

/// Return the project's live token pair, creating missing rows lazily.
/// Concurrent enablers race the partial unique index; losers re-read the row.
pub async fn ensure_pair(
    db: &PgPool,
    crypto: &Crypto,
    project_id: &str,
) -> Result<ServiceTokenMaterial> {
    for kind in [KIND_SECRET, KIND_PUBLISHABLE] {
        if live_token(db, project_id, kind).await?.is_none() {
            insert_token(db, crypto, project_id, kind).await?;
        }
    }
    Ok(ServiceTokenMaterial {
        secret: decrypt_live(db, crypto, project_id, KIND_SECRET).await?,
        publishable: decrypt_live(db, crypto, project_id, KIND_PUBLISHABLE).await?,
    })
}

/// Rotate the pair atomically enough for the single-binary control plane:
/// old rows are revoked before the replacements insert; clients see no moment
/// with two live rows of a kind.
pub async fn rotate_pair(
    db: &PgPool,
    crypto: &Crypto,
    project_id: &str,
) -> Result<ServiceTokenMaterial> {
    let mut tx = db.begin().await?;
    sqlx::query(
        "UPDATE service_token SET revoked_at = now() WHERE project_id = $1 AND revoked_at IS NULL",
    )
    .bind(project_id)
    .execute(&mut *tx)
    .await?;
    for kind in [KIND_SECRET, KIND_PUBLISHABLE] {
        let raw = raw_token(kind);
        sqlx::query(
            "INSERT INTO service_token (id, project_id, kind, token_enc, token_hash)
             VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(token_hex(16))
        .bind(project_id)
        .bind(kind)
        .bind(crypto.encrypt(&raw)?)
        .bind(token_hash(&raw))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    ensure_pair(db, crypto, project_id).await
}

/// True when the project has an active link to a managed primitive.
pub async fn has_active_primitive(db: &PgPool, project_id: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(
           SELECT 1 FROM storage_project sp
           JOIN storage s ON s.id = sp.storage_id
           WHERE sp.project_id = $1 AND s.type IN ('blob','kv') AND s.status = 'active'
         )",
    )
    .bind(project_id)
    .fetch_one(db)
    .await?)
}

/// Token material for deploy-time env injection. Rows are ensured here too so
/// a primitive enabled before this code existed still receives credentials.
pub async fn runtime_pair(
    db: &PgPool,
    crypto: &Crypto,
    project_id: &str,
) -> Result<Option<ServiceTokenMaterial>> {
    if !has_active_primitive(db, project_id).await? {
        return Ok(None);
    }
    Ok(Some(ensure_pair(db, crypto, project_id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_shape_and_hash() {
        assert_eq!(token_hash("abc"), sha256_hex("abc"));
        assert!(raw_token(KIND_SECRET).starts_with("rk_"));
        assert!(raw_token(KIND_PUBLISHABLE).starts_with("rkp_"));
        assert_ne!(raw_token(KIND_SECRET), raw_token(KIND_SECRET));
    }
}
