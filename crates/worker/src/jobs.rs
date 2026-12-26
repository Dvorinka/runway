//! Postgres job queue — `SELECT ... FOR UPDATE SKIP LOCKED`.
//! Replaces taskiq+Redis. Job kinds map to functions in `deploy.rs`.

use std::time::Duration;

use chrono::Duration as ChronoDuration;
use serde_json::Value;
use sqlx::PgPool;

use crate::deploy;
use crate::Ctx;

const BATCH: i64 = 8;
/// Safety fallback when a job is inserted outside this process (or a wake
/// is coalesced). In-process enqueues wake the loop immediately via Notify.
const POLL_MS: u64 = 500;
const MAX_ATTEMPTS: i32 = 3;
/// A claimed job refreshes `locked_at` every HEARTBEAT_SECONDS; a row whose
/// lock is older than LEASE_SECONDS belongs to a dead worker and is requeued.
/// This replaces the old "requeue every running row at startup" behavior,
/// which could steal live jobs when a second worker started.
const HEARTBEAT_SECONDS: u64 = 15;
const LEASE_SECONDS: i64 = 60;
const REAP_INTERVAL: Duration = Duration::from_secs(15);

pub async fn run(ctx: Ctx) {
    let mut last_reap = std::time::Instant::now();
    if let Err(e) = reap_stale(&ctx.db, LEASE_SECONDS).await {
        tracing::warn!(error = %e, "stale job reap failed");
    }
    loop {
        // Drain until a claim returns fewer than one full batch.
        loop {
            match tick(&ctx).await {
                Ok(0) => break,
                Ok(n) if n < BATCH as usize => break,
                Ok(_) => continue,
                Err(e) => {
                    tracing::error!(error = %e, "job loop tick failed");
                    break;
                }
            }
        }
        if last_reap.elapsed() >= REAP_INTERVAL {
            if let Err(e) = reap_stale(&ctx.db, LEASE_SECONDS).await {
                tracing::warn!(error = %e, "stale job reap failed");
            }
            last_reap = std::time::Instant::now();
        }
        tokio::select! {
            _ = ctx.job_notify.notified() => {}
            _ = tokio::time::sleep(Duration::from_millis(POLL_MS)) => {}
        }
    }
}

/// Requeue `running` rows whose worker stopped heartbeating for more than
/// `lease_seconds`. Live workers refresh `locked_at` every
/// HEARTBEAT_SECONDS, so concurrent workers and restarts never double-run
/// an active job.
async fn reap_stale(db: &PgPool, lease_seconds: i64) -> anyhow::Result<()> {
    let res = sqlx::query(
        "UPDATE job SET status = 'pending', locked_at = NULL,
         last_error = 'requeued after worker lease expired', updated_at = now()
         WHERE status = 'running'
           AND (locked_at IS NULL OR locked_at < now() - make_interval(secs => $1))",
    )
    .bind(lease_seconds)
    .execute(db)
    .await?;
    if res.rows_affected() > 0 {
        tracing::warn!(count = res.rows_affected(), "requeued stale jobs");
    }
    Ok(())
}

async fn tick(ctx: &Ctx) -> anyhow::Result<usize> {
    // Claim a batch atomically: one statement locks pending rows, marks
    // them running and returns them — no SELECT/UPDATE transaction gap.
    let jobs: Vec<(i64, String, Value, i32)> = sqlx::query_as(
        "WITH claimed AS (
             UPDATE job SET status = 'running', locked_at = now(), updated_at = now()
             WHERE id IN (
                 SELECT id FROM job
                 WHERE status = 'pending' AND run_at <= now()
                 ORDER BY run_at, id
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED
             )
             RETURNING id, kind, payload, attempts
         )
         SELECT id, kind, payload, attempts FROM claimed ORDER BY id",
    )
    .bind(BATCH)
    .fetch_all(&ctx.db)
    .await?;
    let claimed = jobs.len();

    for (id, kind, payload, attempts) in jobs {
        let ctx = ctx.clone();
        // `work` runs the job while this task heartbeats its lease and
        // awaits the JoinHandle so a panic still lands the job as
        // failed/retried.
        let work_ctx = ctx.clone();
        let work_kind = kind.clone();
        let heartbeat_db = ctx.db.clone();
        let mut work = tokio::spawn(async move { dispatch(&work_ctx, &kind, &payload).await });
        tokio::spawn(async move {
            let mut hb = tokio::time::interval(Duration::from_secs(HEARTBEAT_SECONDS));
            hb.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            hb.tick().await;
            let result = loop {
                tokio::select! {
                    res = &mut work => {
                        break match res {
                            Ok(r) => r,
                            Err(e) => Err(anyhow::anyhow!("job task panicked: {e}")),
                        };
                    }
                    _ = hb.tick() => {
                        let _ = sqlx::query(
                            "UPDATE job SET locked_at = now(), updated_at = now()
                             WHERE id = $1 AND status = 'running'",
                        )
                        .bind(id)
                        .execute(&heartbeat_db)
                        .await;
                    }
                }
            };
            match result {
                Ok(()) => {
                    let _ = sqlx::query(
                        "UPDATE job SET status = 'done', updated_at = now() WHERE id = $1",
                    )
                    .bind(id)
                    .execute(&ctx.db)
                    .await;
                }
                Err(e) => {
                    tracing::warn!(job_id = id, kind = work_kind, error = %e, "job failed");
                    let retry = attempts + 1 < MAX_ATTEMPTS;
                    let _ = if retry {
                        sqlx::query(
                            "UPDATE job SET status = 'pending', attempts = attempts + 1,
                             last_error = $2, run_at = now() + interval '5 seconds' * $3,
                             updated_at = now()
                             WHERE id = $1",
                        )
                        .bind(id)
                        .bind(e.to_string())
                        .bind((attempts + 1) as i64)
                        .execute(&ctx.db)
                        .await
                    } else {
                        sqlx::query(
                            "UPDATE job SET status = 'failed', attempts = attempts + 1,
                             last_error = $2, updated_at = now() WHERE id = $1",
                        )
                        .bind(id)
                        .bind(e.to_string())
                        .execute(&ctx.db)
                        .await
                    };
                }
            }
        });
    }
    Ok(claimed)
}

async fn dispatch(ctx: &Ctx, kind: &str, payload: &Value) -> anyhow::Result<()> {
    match kind {
        "start_deployment" => deploy::start(ctx, str_payload(payload, "deployment_id")?).await,
        "finalize_deployment" => {
            deploy::finalize(ctx, str_payload(payload, "deployment_id")?).await
        }
        "fail_deployment" => {
            deploy::fail(
                ctx,
                str_payload(payload, "deployment_id")?,
                payload
                    .get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("deploy"),
                payload.get("reason").and_then(|v| v.as_str()),
            )
            .await
        }
        "delete_container" => {
            deploy::delete_container(ctx, str_payload(payload, "deployment_id")?).await
        }
        "cleanup_inactive_containers" => {
            deploy::cleanup_inactive(ctx, str_payload(payload, "project_id")?).await
        }
        "delete_project" => {
            crate::cleanup::delete_project(ctx, str_payload(payload, "project_id")?).await
        }
        "delete_team" => crate::cleanup::delete_team(ctx, str_payload(payload, "team_id")?).await,
        "delete_user" => {
            crate::cleanup::delete_user(
                ctx,
                payload
                    .get("user_id")
                    .and_then(|v| v.as_i64())
                    .ok_or_else(|| anyhow::anyhow!("job payload missing 'user_id'"))?,
            )
            .await
        }
        "reconcile_edge_network" => {
            deploy::reconcile_edge_network(ctx, str_payload_opt(payload, "deployment_id")).await
        }
        "ensure_instance_tunnel" => crate::tunnel::ensure_instance(ctx).await,
        "teardown_instance_tunnel" => crate::tunnel::teardown_instance(ctx).await,
        "provision_storage" => {
            crate::storage::provision(ctx, str_payload(payload, "storage_id")?).await
        }
        "deprovision_storage" => {
            crate::storage::deprovision(ctx, str_payload(payload, "storage_id")?).await
        }
        "reset_storage" => crate::storage::reset(ctx, str_payload(payload, "storage_id")?).await,
        other => anyhow::bail!("unknown job kind: {other}"),
    }
}

fn str_payload<'a>(payload: &'a Value, key: &str) -> anyhow::Result<&'a str> {
    payload
        .get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow::anyhow!("job payload missing '{key}'"))
}

fn str_payload_opt(payload: &Value, key: &str) -> Option<String> {
    payload.get(key).and_then(|v| v.as_str()).map(String::from)
}

pub async fn enqueue_deferred(
    db: &PgPool,
    kind: &str,
    payload: Value,
    defer_seconds: i64,
) -> anyhow::Result<i64> {
    let run_at = chrono::Utc::now() + ChronoDuration::seconds(defer_seconds);
    let (id,): (i64,) =
        sqlx::query_as("INSERT INTO job (kind, payload, run_at) VALUES ($1,$2,$3) RETURNING id")
            .bind(kind)
            .bind(payload)
            .bind(run_at)
            .fetch_one(db)
            .await?;
    if defer_seconds <= 0 {
        runway_core::deploy::job_notify().notify_one();
    }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    static ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[tokio::test]
    async fn reconcile_edge_job_respects_disable_flag() {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        let data_dir = format!("{home}/.cache/runway-phase2-work/worker-reconcile-test");
        let _ = std::fs::create_dir_all(&data_dir);
        std::env::set_var("APP_HOSTNAME", "runway.test");
        std::env::set_var("DEPLOY_DOMAIN", "deploy.test");
        std::env::set_var("DATABASE_URL", "postgres://postgres@127.0.0.1:1/postgres");
        std::env::set_var("SECRET_KEY", "worker-reconcile-test-secret");
        std::env::set_var("ENCRYPTION_KEY", "worker-reconcile-test-encryption");
        std::env::set_var("DATA_DIR", &data_dir);
        std::env::set_var("RUNWAY_DISABLE_EDGE_RECONCILE", "true");

        let settings = runway_core::Settings::from_env().expect("settings");
        assert!(settings.disable_edge_reconcile);
        let db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .connect_lazy(&settings.database_url)
            .expect("lazy pool");
        let docker = runway_core::docker::connect(&settings).expect("docker client");
        let crypto = runway_core::crypto::Crypto::new(&settings.encryption_key).expect("crypto");
        let bus = runway_core::events::EventBus::new();
        let ctx = Ctx {
            db,
            settings: settings.clone(),
            docker,
            crypto,
            bus: bus.clone(),
            logs: runway_core::logs::LogStore::new(&settings.data_dir, bus),
            github: runway_core::github::GithubService::from_settings(&settings),
            http: reqwest::Client::new(),
            http_probe: reqwest::Client::new(),
            job_notify: runway_core::deploy::job_notify(),
        };
        drop(_guard);

        // With the flag on, the queued job must return before any Docker or DB
        // access; the lazy pool points at a closed port.
        let result = dispatch(
            &ctx,
            "reconcile_edge_network",
            &json!({"deployment_id": "missing"}),
        )
        .await;
        assert!(result.is_ok(), "guarded job failed: {result:?}");
        let _ = std::fs::remove_dir_all(&data_dir);
    }
}
