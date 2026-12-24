//! Monitor loop — port of workers/monitor.py.
//!
//! Polls `deploy`-status deployments: probes the container's HTTP port via
//! the workspace network (the runway container attaches itself), then
//! enqueues finalize on success or fail on exit/timeout. Also sweeps
//! observed_status for completed deployments.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use bollard::query_parameters::InspectContainerOptions;
use chrono::Utc;
use serde_json::json;

use runway_core::deploy::{self, edge_network_name};
use runway_core::docker as dkr;
use runway_core::models::Deployment;

use crate::Ctx;

/// deployment_id → deadline for readiness probing.
type ProbeState = HashMap<String, chrono::DateTime<Utc>>;
/// deployment_id → last metrics sample (stats calls are not free).
type SampleState = HashMap<String, tokio::time::Instant>;
/// deployment_id → (last health probe, consecutive failures).
type HealthState = HashMap<String, (tokio::time::Instant, u32)>;

const SAMPLE_INTERVAL: Duration = Duration::from_secs(30);

pub async fn run(ctx: Ctx) {
    let interval = Duration::from_secs(ctx.settings.monitor_interval_seconds.max(1));
    let mut ticker = tokio::time::interval(interval);
    let mut probe_state: ProbeState = HashMap::new();
    let mut sample_state: SampleState = HashMap::new();
    let mut health_state: HealthState = HashMap::new();
    let mut last_prune = tokio::time::Instant::now();
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_default();

    loop {
        ticker.tick().await;
        if let Err(e) = tick(
            &ctx,
            &http,
            &mut probe_state,
            &mut sample_state,
            &mut health_state,
        )
        .await
        {
            tracing::error!(error = %e, "monitor tick failed");
        }
        // Retention sweep: 24h of 30s metric samples ≈ 2.9k
        // rows/deployment; deployment log files are dropped after 7d.
        if last_prune.elapsed() > Duration::from_secs(3600) {
            last_prune = tokio::time::Instant::now();
            let _ =
                sqlx::query("DELETE FROM deployment_metric WHERE ts < now() - interval '24 hours'")
                    .execute(&ctx.db)
                    .await;
            let _ = sqlx::query(
                "DELETE FROM notification WHERE
                    (read AND created_at < now() - interval '30 days') OR
                    created_at < now() - interval '90 days'",
            )
            .execute(&ctx.db)
            .await;
            let removed = ctx.logs.prune_older_than(7).await;
            if removed > 0 {
                tracing::info!(removed, "pruned stale deployment logs");
            }
        }
    }
}

async fn tick(
    ctx: &Ctx,
    http: &reqwest::Client,
    probe_state: &mut ProbeState,
    sample_state: &mut SampleState,
    health_state: &mut HealthState,
) -> anyhow::Result<()> {
    // Active deployments being brought up.
    let deploying: Vec<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment
         WHERE status = 'deploy' AND conclusion IS NULL AND container_id IS NOT NULL",
    )
    .fetch_all(&ctx.db)
    .await?;

    let deploying_ids: HashSet<String> = deploying.iter().map(|d| d.id.clone()).collect();
    probe_state.retain(|id, _| deploying_ids.contains(id));

    let self_id = dkr::self_container_id();
    let mut used_networks: HashSet<String> = HashSet::new();
    // Remote-node docker clients + node rows, resolved lazily per tick.
    let mut node_clients: HashMap<String, bollard::Docker> = HashMap::new();
    let mut node_hosts: HashMap<String, String> = HashMap::new();

    for dep in &deploying {
        let Some(container_id) = dep.container_id.clone() else {
            continue;
        };
        let deadline = probe_state
            .entry(dep.id.clone())
            .or_insert_with(|| {
                Utc::now()
                    + chrono::Duration::seconds(ctx.settings.deployment_timeout_seconds as i64)
            })
            .to_owned();

        // Remote deployments live on their node's daemon.
        let node_client = match dep.remote_node_id.as_deref() {
            Some(nid) => {
                if !node_clients.contains_key(nid) {
                    if let Some(c) = dkr::node_client(&ctx.db, nid, &ctx.crypto).await {
                        node_clients.insert(nid.to_string(), c);
                    }
                }
                if !node_hosts.contains_key(nid) {
                    if let Some(h) = node_host(&ctx.db, nid).await {
                        node_hosts.insert(nid.to_string(), h);
                    }
                }
                node_clients.get(nid)
            }
            None => None,
        };
        let docker = node_client.unwrap_or(&ctx.docker);
        if dep.remote_node_id.is_some() && node_client.is_none() {
            // Node gone/unreachable — don't probe local and misjudge.
            continue;
        }

        let info = match docker
            .inspect_container(&container_id, None::<InspectContainerOptions>)
            .await
        {
            Ok(i) => i,
            Err(e) if dkr::is_not_found(&e) => {
                enqueue_fail(ctx, &dep.id, "deploy", "container not found").await;
                continue;
            }
            Err(e) => {
                tracing::warn!(deployment_id = dep.id, error = %e, "inspect failed");
                continue;
            }
        };

        let state = info.state.clone().unwrap_or_default();
        let running = state.running.unwrap_or(false);
        // Without this a crash loop during startup burns the whole
        // readiness timeout and is then misreported as "wrong port".
        let looping = dkr::is_crash_looping(&state, info.restart_count.unwrap_or(0));
        if !running || looping {
            let exit = state.exit_code.unwrap_or(-1);
            ctx.logs
                .info(&dep.id, &format!("Container exited (code {exit})"))
                .await;
            // devpush exit-code reasons — keep verbatim for parity.
            let reason = match exit {
                0 => "App exited unexpectedly. Ensure your app keeps running and doesn't exit on its own.".to_string(),
                137 => "App was killed (out of memory or manually stopped). Try increasing memory limits.".to_string(),
                1 => "App crashed on startup. Check deployment logs for error details.".to_string(),
                c => format!("App exited with code {c}. Check deployment logs for error details."),
            };
            enqueue_fail(ctx, &dep.id, "deploy", &reason).await;
            continue;
        }

        let url = if let Some(nid) = dep.remote_node_id.as_deref() {
            // Remote: probe the published node port — the same address
            // Traefik will load-balance to. Container IPs on a remote
            // daemon aren't reachable from here.
            let Some(host) = node_hosts.get(nid) else {
                continue;
            };
            let Some(port) = dep.remote_port else {
                continue;
            };
            format!("http://{host}:{port}/")
        } else {
            // Probe on the workspace network (cross-team isolation lives
            // there; edge is traefik-facing only).
            let ws_network = dkr::container_label(&info, "runway.workspace_network");
            let edge = dkr::container_label(&info, "runway.edge_network")
                .unwrap_or_else(|| edge_network_name(&dep.id));
            used_networks.insert(edge);

            if let Some(net) = ws_network.clone() {
                used_networks.insert(net.clone());
                if let Some(self_id) = self_id.as_deref() {
                    let _ = dkr::connect_to_network(&ctx.docker, Some(self_id), Some(&net)).await;
                }
            }

            let networks = info
                .network_settings
                .as_ref()
                .and_then(|ns| ns.networks.as_ref())
                .cloned()
                .unwrap_or_default();
            let ip = ws_network
                .as_ref()
                .and_then(|net| networks.get(net))
                .and_then(|ep| ep.ip_address.clone())
                .filter(|ip| !ip.is_empty());

            let Some(ip) = ip else { continue };
            format!("http://{ip}:{}/", dep.serve_port())
        };
        let ready = http.get(&url).send().await.is_ok();
        if ready {
            ctx.logs.info(&dep.id, "Application is ready").await;
            deploy::enqueue(
                &ctx.db,
                "finalize_deployment",
                json!({ "deployment_id": dep.id }),
                0,
            )
            .await?;
            // Move status forward so we don't enqueue twice before the
            // finalize job runs.
            deploy::update_status(
                &ctx.db,
                &ctx.bus,
                &dep.id,
                Some("finalize"),
                None,
                None,
                None,
            )
            .await?;
            probe_state.remove(&dep.id);
        } else if Utc::now() > deadline {
            ctx.logs
                .info(&dep.id, "Timed out waiting for app readiness")
                .await;
            enqueue_fail(
                ctx,
                &dep.id,
                "deploy",
                &format!(
                    "Timed out waiting for app to respond on port {}. Ensure your app starts an HTTP server on the configured port.",
                    dep.serve_port()
                ),
            )
            .await;
            probe_state.remove(&dep.id);
        }
    }

    // Detach the probe (us) from workspace networks nothing uses.
    if let Some(self_id) = &self_id {
        detach_from_unused(ctx, self_id, &used_networks).await;
    }

    // Observed-state sweep for running containers (reconcile-lite; the
    // full reconciler runs on a slower cadence in reconcile.rs).
    let running: Vec<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment
         WHERE container_status = 'running' AND conclusion = 'succeeded'
           AND container_id IS NOT NULL",
    )
    .fetch_all(&ctx.db)
    .await?;
    for dep in running {
        let Some(cid) = dep.container_id.clone() else {
            continue;
        };
        let docker = match dep.remote_node_id.as_deref() {
            Some(nid) => {
                if !node_clients.contains_key(nid) {
                    if let Some(c) = dkr::node_client(&ctx.db, nid, &ctx.crypto).await {
                        node_clients.insert(nid.to_string(), c);
                    }
                }
                match node_clients.get(nid) {
                    Some(c) => c,
                    None => continue,
                }
            }
            None => &ctx.docker,
        };
        let Some((docker_observed, exit_code)) = dkr::inspect_observed(docker, &cid).await else {
            continue;
        };
        let mut observed = docker_observed;

        // HTTP health check — container-up-but-app-dead is invisible to
        // docker inspect. `config.health_check` = "path" or
        // {path, interval_seconds, failures}; the probe is throttled and
        // only fires while docker says running.
        if observed == "running" {
            observed = health_probe(ctx, http, docker, &dep, &cid, health_state)
                .await
                .unwrap_or(observed);
        } else {
            health_state.remove(&dep.id);
        }

        // Notify once per crash episode. The conditional UPDATE claims
        // the running → down transition — only the writer that flips
        // the row may alert — and crash_notified_recently absorbs flap
        // between instances that disagree on container state (e.g. a
        // second instance pointed at a different daemon) and restart
        // loops.
        let down = match (observed.as_str(), exit_code) {
            ("dead", _) | ("not_found", _) | ("unhealthy", _) => true,
            ("exited", c) => c != Some(0),
            _ => false,
        };
        // Reconcile-parity: consecutive 404s accumulate so other
        // consumers can tell "blip" from "gone".
        let missing_count = if observed == "not_found" {
            dep.observed_missing_count + 1
        } else {
            0
        };
        let mut claimed = false;
        if down && matches!(dep.observed_status.as_deref(), None | Some("running")) {
            claimed = sqlx::query(
                "UPDATE deployment SET observed_status = $1, observed_exit_code = $2,
                 observed_at = now(), observed_last_seen_at = now(),
                 observed_missing_count = $4 WHERE id = $3
                   AND (observed_status IS NULL OR observed_status = 'running')",
            )
            .bind(&observed)
            .bind(exit_code)
            .bind(&dep.id)
            .bind(missing_count)
            .execute(&ctx.db)
            .await?
            .rows_affected()
                == 1;
            if claimed && !crash_notified_recently(ctx, &dep).await {
                notify_crash(ctx, &dep, &observed, exit_code.map(|c| c as i32)).await;
            }
        }
        // The row is rewritten only on change or once a minute: with N
        // containers and a 2s tick, unconditional writes saturate the disk
        // of a small host.
        let unchanged = dep.observed_status.as_deref() == Some(observed.as_str())
            && dep.observed_exit_code.map(i64::from) == exit_code
            && dep.observed_missing_count == missing_count
            && dep
                .observed_at
                .is_some_and(|t| Utc::now() - t < chrono::Duration::seconds(60));
        if !claimed && !unchanged {
            sqlx::query(
                "UPDATE deployment SET observed_status = $1, observed_exit_code = $2,
                 observed_at = now(), observed_last_seen_at = now(),
                 observed_missing_count = $4 WHERE id = $3",
            )
            .bind(&observed)
            .bind(exit_code)
            .bind(&dep.id)
            .bind(missing_count)
            .execute(&ctx.db)
            .await?;
        }

        // Throttled stats sample → deployment_metric for sparklines.
        if observed == "running" {
            let due = sample_state
                .get(&dep.id)
                .map(|t| t.elapsed() >= SAMPLE_INTERVAL)
                .unwrap_or(true);
            if due {
                if let Some(s) = dkr::stats_snapshot(docker, &cid).await {
                    let _ = sqlx::query(
                        "INSERT INTO deployment_metric
                         (deployment_id, cpu_pct, mem_used, net_rx, net_tx, pids)
                         VALUES ($1,$2,$3,$4,$5,$6)",
                    )
                    .bind(&dep.id)
                    .bind(s.cpu_pct)
                    .bind(s.mem_used as i64)
                    .bind(s.net_rx as i64)
                    .bind(s.net_tx as i64)
                    .bind(s.pids as i64)
                    .execute(&ctx.db)
                    .await;
                }
                sample_state.insert(dep.id.clone(), tokio::time::Instant::now());
            }
        } else {
            sample_state.remove(&dep.id);
        }
    }
    Ok(())
}

/// Ongoing HTTP health check for running deployments. Config:
/// `config.health_check` = "path" or `{path, interval_seconds, failures}`.
/// Returns the observed override — "unhealthy" once consecutive probes
/// reach `failures`, "running" while healthy or inside the throttle
/// window; None when not configured or the target can't be resolved.
async fn health_probe(
    ctx: &Ctx,
    http: &reqwest::Client,
    docker: &bollard::Docker,
    dep: &Deployment,
    cid: &str,
    health_state: &mut HealthState,
) -> Option<String> {
    let hc = dep.config.get("health_check")?;
    let (path, interval, threshold) = match hc {
        serde_json::Value::String(p) => (p.clone(), 30_u64, 3_u32),
        serde_json::Value::Object(o) => (
            o.get("path")?.as_str()?.to_string(),
            o.get("interval_seconds")
                .and_then(|v| v.as_u64())
                .unwrap_or(30)
                .max(5),
            o.get("failures").and_then(|v| v.as_u64()).unwrap_or(3) as u32,
        ),
        _ => return None,
    };
    let (last, fails) = health_state
        .get(&dep.id)
        .copied()
        .unwrap_or_else(|| (tokio::time::Instant::now() - Duration::from_secs(3600), 0));
    if last.elapsed() < Duration::from_secs(interval) {
        return Some(if fails >= threshold {
            "unhealthy".into()
        } else {
            "running".into()
        });
    }

    let url = if let Some(nid) = dep.remote_node_id.as_deref() {
        let host = node_host(&ctx.db, nid).await?;
        let port = dep.remote_port?;
        format!("http://{host}:{port}{path}")
    } else {
        let info = docker
            .inspect_container(cid, None::<InspectContainerOptions>)
            .await
            .ok()?;
        let ip = info
            .network_settings
            .as_ref()
            .and_then(|ns| ns.networks.as_ref())
            .and_then(|nets| {
                nets.values()
                    .filter_map(|ep| ep.ip_address.clone())
                    .find(|ip| !ip.is_empty())
            })?;
        format!("http://{ip}:{}{path}", dep.serve_port())
    };

    let healthy = http
        .get(&url)
        .send()
        .await
        .map(|r| r.status().as_u16() < 400)
        .unwrap_or(false);
    if healthy {
        health_state.insert(dep.id.clone(), (tokio::time::Instant::now(), 0));
        return Some("running".into());
    }
    let fails = fails + 1;
    health_state.insert(dep.id.clone(), (tokio::time::Instant::now(), fails));
    Some(if fails >= threshold {
        "unhealthy".into()
    } else {
        "running".into()
    })
}

async fn enqueue_fail(ctx: &Ctx, deployment_id: &str, status: &str, reason: &str) {
    let _ = deploy::enqueue(
        &ctx.db,
        "fail_deployment",
        json!({ "deployment_id": deployment_id, "status": status, "reason": reason }),
        0,
    )
    .await;
    // Guard against double-processing while the job is queued.
    let _ =
        sqlx::query("UPDATE deployment SET status = 'fail' WHERE id = $1 AND conclusion IS NULL")
            .bind(deployment_id)
            .execute(&ctx.db)
            .await;
}

/// Disconnect our own container from workspace networks no deployment uses.
async fn detach_from_unused(ctx: &Ctx, self_id: &str, used: &HashSet<String>) {
    let Ok(info) = ctx
        .docker
        .inspect_container(self_id, None::<InspectContainerOptions>)
        .await
    else {
        return;
    };
    let Some(networks) = info
        .network_settings
        .as_ref()
        .and_then(|ns| ns.networks.as_ref())
    else {
        return;
    };
    for name in networks.keys() {
        if name.starts_with(deploy::WORKSPACE_NETWORK_PREFIX) && !used.contains(name) {
            // Only detach when no deployment remains on it.
            match dkr::network_has_deployments(&ctx.docker, name).await {
                Ok(true) => continue,
                _ => {
                    let _ =
                        dkr::disconnect_from_network(&ctx.docker, Some(self_id), Some(name)).await;
                }
            }
        }
    }
}

/// True when a `deployment.crashed` notification for this deployment
/// already exists in the last 15 minutes. Rows are matched on the
/// deployment link. A failed check counts as clear — a crash alert is
/// the safer side to err on.
async fn crash_notified_recently(ctx: &Ctx, dep: &Deployment) -> bool {
    sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM notification
         WHERE type = 'deployment.crashed' AND link LIKE $1
           AND created_at > now() - interval '15 minutes'",
    )
    .bind(format!("%/deployments/{}", dep.id))
    .fetch_one(&ctx.db)
    .await
    .unwrap_or(0)
        > 0
}

/// Team notification + `deployment.crashed` webhook when a serving
/// container goes down. Best-effort — a lookup failure just skips it.
async fn notify_crash(ctx: &Ctx, dep: &Deployment, observed: &str, exit_code: Option<i32>) {
    let project: Option<runway_core::models::Project> =
        sqlx::query_as("SELECT * FROM project WHERE id = $1")
            .bind(&dep.project_id)
            .fetch_optional(&ctx.db)
            .await
            .ok()
            .flatten();
    let Some(project) = project else {
        return;
    };
    let reason = match observed {
        "not_found" => "container is missing".to_string(),
        "dead" => "container is dead".to_string(),
        "unhealthy" => "health check is failing".to_string(),
        _ => format!("container exited (code {})", exit_code.unwrap_or(-1)),
    };
    runway_core::audit::notify_team(
        &ctx.db,
        &project.team_id,
        "deployment.crashed",
        &format!("App down: {}", project.name),
        runway_core::audit::Notify {
            body: Some(&format!("{} — {}", &dep.id[..7.min(dep.id.len())], reason)),
            link: Some(&format!("/deployments/{}", dep.id)),
            project_id: Some(&dep.project_id),
            ..Default::default()
        },
    )
    .await;
    runway_core::webhook::send_deployment_webhooks(
        &ctx.db,
        &ctx.crypto,
        &ctx.settings,
        &project,
        dep,
        "crashed",
    )
    .await;
}

/// Node `host` (the address Traefik/monitor reach) for a remote node.
async fn node_host(db: &sqlx::PgPool, node_id: &str) -> Option<String> {
    sqlx::query_scalar("SELECT host FROM remote_node WHERE id = $1")
        .bind(node_id)
        .fetch_optional(db)
        .await
        .ok()
        .flatten()
}
