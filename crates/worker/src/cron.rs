//! Cron tick loop: fires scheduled deployments and HTTP calls.
//!
//! Port of devpush `workers/tasks/cron.py`: every minute, find enabled
//! jobs whose `next_run_at` lapsed, resolve the branch head, and create
//! a deployment. `next_run_at` advances by the parsed interval even on
//! failure so a broken job doesn't wedge the loop.
//!
//! `kind = 'http'` jobs (Vercel Cron parity) send a signed request to a path
//! on the project's own deployment instead of redeploying it.

use runway_core::models::Project;
use serde_json::json;

use crate::Ctx;

/// Interval between cron sweeps.
const TICK_SECONDS: u64 = 60;

/// How long an HTTP job may take before it counts as failed.
const HTTP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

#[derive(sqlx::FromRow)]
struct DueJob {
    id: String,
    project_id: String,
    name: String,
    schedule: String,
    branch: String,
    environment_id: Option<String>,
    kind: String,
    http_path: Option<String>,
    http_method: Option<String>,
    secret_enc: Option<String>,
}

/// Spawn the cron loop.
pub fn spawn(ctx: Ctx) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(TICK_SECONDS));
        loop {
            ticker.tick().await;
            if let Err(e) = tick(&ctx).await {
                tracing::warn!(error = %e, "cron tick failed");
            }
        }
    });
}

async fn tick(ctx: &Ctx) -> anyhow::Result<()> {
    let due: Vec<DueJob> = sqlx::query_as(
        "SELECT id, project_id, name, schedule, branch, environment_id,
                kind, http_path, http_method, secret_enc
         FROM cron_job
         WHERE enabled AND next_run_at <= now()
         ORDER BY next_run_at",
    )
    .fetch_all(&ctx.db)
    .await?;

    for job in due {
        let (job_id, project_id, branch) = (&job.id, &job.project_id, &job.branch);
        let interval = runway_core::cron::parse_schedule(&job.schedule).max(1);
        // Advance the job first — whether or not the deploy succeeds it
        // must not fire again on the next tick.
        sqlx::query(
            "UPDATE cron_job SET last_run_at = now(),
                next_run_at = now() + make_interval(mins => $2)
             WHERE id = $1",
        )
        .bind(job_id)
        .bind(interval as i32)
        .execute(&ctx.db)
        .await?;

        let project: Option<runway_core::models::Project> =
            sqlx::query_as("SELECT * FROM project WHERE id = $1 AND status = 'active'")
                .bind(project_id)
                .fetch_optional(&ctx.db)
                .await?;
        let Some(project) = project else {
            tracing::warn!(job = %job_id, "cron: project gone, disabling");
            sqlx::query("UPDATE cron_job SET enabled = false WHERE id = $1")
                .bind(job_id)
                .execute(&ctx.db)
                .await?;
            continue;
        };

        if job.kind == "http" {
            // Off the loop: a slow endpoint must not delay other jobs.
            let ctx = ctx.clone();
            tokio::spawn(async move {
                let result = call(&ctx, &project, &job).await;
                let (status, error) = match &result {
                    Ok(code) if *code < 400 => (code.to_string(), None),
                    Ok(code) => (code.to_string(), Some(format!("endpoint returned {code}"))),
                    Err(e) => ("error".to_string(), Some(format!("{e:#}"))),
                };
                record(&ctx, &job.id, &status, error.as_deref()).await;
            });
            continue;
        }

        let result = runway_core::deploy::resolve_commit(
            &ctx.db,
            &ctx.crypto,
            ctx.github.if_configured(),
            &project,
            branch,
        )
        .await;
        let commit = match result {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!(job = %job_id, project = %project_id, error = %e,
                    "cron: commit resolution failed");
                record(
                    ctx,
                    job_id,
                    "error",
                    Some(&format!("commit resolution failed: {e}")),
                )
                .await;
                continue;
            }
        };
        match runway_core::deploy::create(
            &ctx.db,
            &ctx.bus,
            &ctx.crypto,
            &project,
            branch,
            &commit,
            "cron",
            None,
            None,
        )
        .await
        {
            Ok(dep) => {
                tracing::info!(job = %job_id, deployment = %dep.id, "cron deployed");
                record(ctx, job_id, "deployed", None).await;
            }
            Err(e) => {
                tracing::warn!(job = %job_id, error = %e, "cron deploy create failed");
                record(ctx, job_id, "error", Some(&e.to_string())).await;
            }
        }
    }
    Ok(())
}

/// Outcome of the latest run, shown in the dashboard and `list_cron_jobs`.
async fn record(ctx: &Ctx, job_id: &str, status: &str, error: Option<&str>) {
    let error = error.map(|e| e.chars().take(500).collect::<String>());
    if let Err(e) =
        sqlx::query("UPDATE cron_job SET last_status = $2, last_error = $3 WHERE id = $1")
            .bind(job_id)
            .bind(status)
            .bind(error)
            .execute(&ctx.db)
            .await
    {
        tracing::warn!(job = %job_id, error = %e, "cron: outcome not recorded");
    }
}

/// Send the signed request to the job's environment alias (default prod).
async fn call(ctx: &Ctx, project: &Project, job: &DueJob) -> anyhow::Result<u16> {
    let env = job
        .environment_id
        .as_deref()
        .filter(|e| !e.is_empty())
        .unwrap_or("prod");
    let subdomain: String = sqlx::query_scalar(
        "SELECT a.subdomain FROM alias a JOIN deployment d ON d.id = a.deployment_id
         WHERE d.project_id = $1 AND a.type = 'environment_id' AND a.value = $2 LIMIT 1",
    )
    .bind(&project.id)
    .bind(env)
    .fetch_optional(&ctx.db)
    .await?
    .ok_or_else(|| anyhow::anyhow!("environment '{env}' has no live deployment"))?;

    let path = job.http_path.as_deref().unwrap_or("/");
    if !runway_core::cron::valid_http_path(path) {
        anyhow::bail!("invalid http_path");
    }
    let url = format!(
        "{}://{subdomain}.{}{path}",
        ctx.settings.url_scheme, ctx.settings.deploy_domain
    );
    let method: reqwest::Method = job.http_method.as_deref().unwrap_or("POST").parse()?;
    let timestamp = chrono::Utc::now().timestamp();
    let body = if method == reqwest::Method::GET {
        String::new()
    } else {
        json!({ "job_id": job.id, "name": job.name, "project_id": project.id }).to_string()
    };
    let secret = ctx
        .crypto
        .decrypt(job.secret_enc.as_deref().unwrap_or_default())?;

    // Redirects would leave the project's host.
    let http = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let mut req = http
        .request(method, url)
        .header("user-agent", "runway-cron/1")
        .header("x-runway-cron-job", &job.id)
        .header("x-runway-cron-timestamp", timestamp.to_string())
        .header(
            "x-runway-cron-signature",
            runway_core::cron::signature(&secret, timestamp, &body),
        );
    if !body.is_empty() {
        req = req.header("content-type", "application/json").body(body);
    }
    Ok(req.send().await?.status().as_u16())
}
