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

pub async fn run(ctx: Ctx) {
    // Every `running` row at startup belongs to a dead process — requeue.
    if let Err(e) = reap_orphans(&ctx.db).await {
        tracing::warn!(error = %e, "orphaned job requeue failed");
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
        tokio::select! {
            _ = ctx.job_notify.notified() => {}
            _ = tokio::time::sleep(Duration::from_millis(POLL_MS)) => {}
        }
    }
}

/// `running` rows surviving a restart are orphaned — requeue them.
/// Panics in-flight are handled per-job by the watcher in `tick`.
async fn reap_orphans(db: &PgPool) -> anyhow::Result<()> {
    let res = sqlx::query(
        "UPDATE job SET status = 'pending', locked_at = NULL,
         last_error = 'requeued after restart', updated_at = now()
         WHERE status = 'running'",
    )
    .execute(db)
    .await?;
    if res.rows_affected() > 0 {
        tracing::warn!(count = res.rows_affected(), "requeued orphaned jobs");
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
        // Two tasks: `work` runs the job, the outer task awaits its
        // JoinHandle so a panic still lands the job as failed/retried.
        let work_ctx = ctx.clone();
        let work_kind = kind.clone();
        let work = tokio::spawn(async move { dispatch(&work_ctx, &kind, &payload).await });
        tokio::spawn(async move {
            let result = match work.await {
                Ok(r) => r,
                Err(e) => Err(anyhow::anyhow!("job task panicked: {e}")),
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
