//! Retention sweep: prunes rows that would otherwise grow forever.
//!
//! devpush has no analog - analytics, RUM and magic-link tokens are
//! Runway additions — so bounds are chosen for a self-hosted box:
//! analytics and RUM 90d, expired single-use tokens, read notifications
//! 30d, audit rows per `AUDIT_RETENTION_DAYS` (0 = keep forever).

use sqlx::PgPool;

use crate::Ctx;

/// How often the sweep runs. First tick fires immediately on boot.
const SWEEP_SECONDS: u64 = 24 * 3600;

/// Spawn the retention loop.
pub fn spawn(ctx: Ctx) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(SWEEP_SECONDS));
        loop {
            ticker.tick().await;
            if let Err(e) = sweep(&ctx).await {
                tracing::warn!(error = %e, "retention sweep failed");
            }
        }
    });
}

async fn sweep(ctx: &Ctx) -> anyhow::Result<()> {
    sweep_db(&ctx.db, ctx.settings.audit_retention_days).await
}

async fn sweep_db(db: &PgPool, audit_retention_days: i64) -> anyhow::Result<()> {
    let a = sqlx::query("DELETE FROM analytics_event WHERE ts < now() - interval '90 days'")
        .execute(db)
        .await?
        .rows_affected();
    let rum = sqlx::query("DELETE FROM rum_event WHERE ts < now() - interval '90 days'")
        .execute(db)
        .await?
        .rows_affected();
    let e = sqlx::query(
        "DELETE FROM email_token
         WHERE expires_at < now() OR used_at < now() - interval '7 days'",
    )
    .execute(db)
    .await?
    .rows_affected();
    let n = sqlx::query(
        "DELETE FROM node_token
         WHERE expires_at < now() - interval '7 days'
            OR revoked_at < now() - interval '7 days'",
    )
    .execute(db)
    .await?
    .rows_affected();
    let r = sqlx::query(
        "DELETE FROM notification
         WHERE read AND created_at < now() - interval '30 days'",
    )
    .execute(db)
    .await?
    .rows_affected();
    let mut al = 0u64;
    if audit_retention_days > 0 {
        al = sqlx::query(
            "DELETE FROM audit_log
             WHERE created_at < now() - make_interval(days => $1)",
        )
        .bind(audit_retention_days as i32)
        .execute(db)
        .await?
        .rows_affected();
    }
    if a + rum + e + n + r + al > 0 {
        tracing::info!(
            analytics = a,
            rum = rum,
            email_tokens = e,
            node_tokens = n,
            notifications = r,
            audit_log = al,
            "retention sweep pruned rows"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::sweep_db;
    use sqlx::postgres::PgPoolOptions;

    fn test_db_url() -> String {
        std::env::var("RUNWAY_TEST_DATABASE_URL")
            .or_else(|_| std::env::var("TEST_DATABASE_URL"))
            .expect("set RUNWAY_TEST_DATABASE_URL to a disposable Postgres database")
    }

    #[tokio::test]
    async fn sweep_prunes_old_rum_and_analytics_but_keeps_fresh_rows() {
        let db = PgPoolOptions::new()
            .max_connections(2)
            .connect(&test_db_url())
            .await
            .expect("test db");
        runway_core::db::migrate(&db).await.expect("migrate");
        let tag = runway_core::slugify::token_hex(6);
        let user_id: i64 = sqlx::query_scalar(
            "INSERT INTO \"user\" (email, username, email_verified)
             VALUES ($1,$2,true) RETURNING id",
        )
        .bind(format!("retention-{tag}@runway.test"))
        .bind(format!("retention-{tag}"))
        .fetch_one(&db)
        .await
        .expect("user");
        let team_id = format!("tr{tag}");
        sqlx::query("INSERT INTO team (id, name, created_by_user_id) VALUES ($1,$2,$3)")
            .bind(&team_id)
            .bind(format!("retention team {tag}"))
            .bind(user_id)
            .execute(&db)
            .await
            .expect("team");
        let project_id = format!("pr{tag}");
        sqlx::query(
            "INSERT INTO project (id, team_id, name, slug, repo_provider, repo_full_name,
                                  repo_branch, status, created_by_user_id)
             VALUES ($1,$2,$3,$1,'upload',$1,'main','active',$4)",
        )
        .bind(&project_id)
        .bind(&team_id)
        .bind(format!("retention {tag}"))
        .bind(user_id)
        .execute(&db)
        .await
        .expect("project");

        for (table, extra_cols, extra_vals) in [
            (
                "analytics_event",
                "host, path, kind",
                "'h.test', '/', 'pageview'",
            ),
            ("rum_event", "host, path", "'h.test', '/'"),
        ] {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "INSERT INTO {table} (project_id, ts, {extra_cols})
                 VALUES ($1, now() - interval '100 days', {extra_vals}),
                        ($1, now(), {extra_vals})"
            )))
            .bind(&project_id)
            .execute(&db)
            .await
            .expect("seed events");
        }

        sweep_db(&db, 0).await.expect("sweep");

        for table in ["analytics_event", "rum_event"] {
            let count: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                "SELECT count(*) FROM {table} WHERE project_id = $1"
            )))
            .bind(&project_id)
            .fetch_one(&db)
            .await
            .expect("count");
            assert_eq!(count, 1, "{table} should keep only the fresh row");
            let fresh: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                "SELECT count(*) FROM {table}
                 WHERE project_id = $1 AND ts > now() - interval '1 day'"
            )))
            .bind(&project_id)
            .fetch_one(&db)
            .await
            .expect("fresh count");
            assert_eq!(fresh, 1, "{table} must keep fresh rows");
        }

        sqlx::query("DELETE FROM project WHERE id = $1")
            .bind(&project_id)
            .execute(&db)
            .await
            .ok();
        sqlx::query("DELETE FROM team WHERE id = $1")
            .bind(&team_id)
            .execute(&db)
            .await
            .ok();
        sqlx::query("DELETE FROM \"user\" WHERE id = $1")
            .bind(user_id)
            .execute(&db)
            .await
            .ok();
    }
}
