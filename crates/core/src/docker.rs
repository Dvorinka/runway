use std::collections::HashMap;

use anyhow::Result;
use bollard::errors::Error as BollardError;
use bollard::models::{
    ContainerCreateBody, ContainerInspectResponse, ContainerState, EndpointSettings,
    NetworkConnectRequest, NetworkCreateRequest, NetworkDisconnectRequest,
};
use bollard::query_parameters::{
    CreateContainerOptions, CreateImageOptions, InspectContainerOptions, InspectNetworkOptions,
    ListContainersOptions, ListVolumesOptions, RemoveContainerOptions, StatsOptions,
    StopContainerOptions,
};
use bollard::Docker;

use crate::config::Settings;

pub const LABEL_MANAGED: &str = "runway.managed";
pub const LABEL_ROLE: &str = "runway.role";
pub const LABEL_COM_ROLE: &str = "com.runway.role";
pub const LABEL_DISPLAY_NAME: &str = "runway.display_name";

pub const ROLE_DEPLOYMENT: &str = "deployment";
pub const ROLE_BUILD: &str = "build";
pub const ROLE_FETCH: &str = "fetch";
pub const ROLE_STORAGE: &str = "storage";
pub const ROLE_TUNNEL: &str = "tunnel";

fn short_deployment_id(deployment_id: &str) -> &str {
    &deployment_id[..12.min(deployment_id.len())]
}

fn legacy_short_deployment_id(deployment_id: &str) -> &str {
    &deployment_id[..7.min(deployment_id.len())]
}

/// Docker container name for a serving deployment.
pub fn deployment_container_name(deployment_id: &str) -> String {
    format!("runway-dep-{}", short_deployment_id(deployment_id))
}

/// Docker container name for a throwaway static build container.
pub fn build_container_name(deployment_id: &str) -> String {
    format!("runway-build-{}", short_deployment_id(deployment_id))
}

/// Docker container name for a throwaway Dockerfile source fetch container.
pub fn fetch_container_name(deployment_id: &str) -> String {
    format!("runway-fetch-{}", short_deployment_id(deployment_id))
}

/// Pre-rename serving container name, kept only for compatibility cleanup.
pub fn legacy_deployment_container_name(deployment_id: &str) -> String {
    format!("runner-{}", legacy_short_deployment_id(deployment_id))
}

pub fn legacy_build_container_name(deployment_id: &str) -> String {
    format!("{}-build", legacy_deployment_container_name(deployment_id))
}

pub fn legacy_fetch_container_name(deployment_id: &str) -> String {
    format!("runner-{}-fetch", legacy_short_deployment_id(deployment_id))
}

/// Labels shared by every Runway-created container. The reverse-DNS role
/// plus `runway.role` keep Docker UIs and filters unambiguous about
/// deployment workloads versus CI runners.
pub fn workload_labels(role: &str) -> HashMap<String, String> {
    HashMap::from([
        (LABEL_MANAGED.into(), "true".into()),
        (LABEL_ROLE.into(), role.into()),
        (LABEL_COM_ROLE.into(), role.into()),
    ])
}

/// True for serving deployment containers, including pre-rename legacy
/// `runner-*` containers that predate `runway.role` labels.
pub fn is_deployment_container(labels: Option<&HashMap<String, String>>) -> bool {
    matches!(
        labels.and_then(|l| l.get(LABEL_ROLE)).map(String::as_str),
        None | Some(ROLE_DEPLOYMENT)
    )
}

fn ensure_managed_label(body: &mut ContainerCreateBody) {
    let labels = body.labels.get_or_insert_with(HashMap::new);
    labels
        .entry(LABEL_MANAGED.into())
        .or_insert_with(|| "true".into());
}

pub fn connect(settings: &Settings) -> Result<Docker> {
    docker_client(&settings.docker_host)
}

pub fn docker_client(docker_host: &str) -> Result<Docker> {
    match docker_host {
        "unix:///var/run/docker.sock" | "" => Docker::connect_with_local_defaults()
            .or_else(|_| Docker::connect_with_socket_defaults())
            .map_err(Into::into),
        s if s.starts_with("tcp://") || s.starts_with("http://") || s.starts_with("https://") => {
            let s = s.replacen("tcp://", "http://", 1);
            let addr = s
                .trim_start_matches("http://")
                .trim_start_matches("https://");
            Docker::connect_with_http(addr, 120, bollard::API_DEFAULT_VERSION).map_err(Into::into)
        }
        s => Docker::connect_with_unix(
            s.trim_start_matches("unix://"),
            120,
            bollard::API_DEFAULT_VERSION,
        )
        .map_err(Into::into),
    }
}

pub fn is_not_found(err: &BollardError) -> bool {
    matches!(
        err,
        BollardError::DockerResponseServerError {
            status_code: 404,
            ..
        }
    )
}

/// Inspect a container → `(observed_status, exit_code)`.
/// `Some("not_found")` on 404; `None` when the daemon couldn't be
/// reached (caller should keep the previous observation).
pub async fn inspect_observed(
    docker: &Docker,
    container_id: &str,
) -> Option<(String, Option<i64>)> {
    match docker
        .inspect_container(container_id, None::<InspectContainerOptions>)
        .await
    {
        Ok(info) => observe_state(
            &info.state.unwrap_or_default(),
            info.restart_count.unwrap_or(0),
            chrono::Utc::now(),
        ),
        Err(e) if is_not_found(&e) => Some(("not_found".to_string(), None)),
        Err(_) => None,
    }
}

/// Docker restarts this container over and over: it is between attempts
/// and has already failed several times.
pub fn is_crash_looping(state: &ContainerState, restart_count: i64) -> bool {
    state.restarting.unwrap_or(false) && restart_count >= 3
}

/// Map docker state to an observed status. `None` means "no verdict yet,
/// keep the previous observation".
///
/// Docker reports `Running: true` while it waits out the restart backoff,
/// so `restarting` has to win or a crash loop looks healthy. A container
/// that docker had to restart also needs `SETTLE_SECONDS` of uptime before
/// it counts as running again; otherwise a loop flips running/exited on
/// every attempt and alerts each time.
fn observe_state(
    s: &ContainerState,
    restart_count: i64,
    now: chrono::DateTime<chrono::Utc>,
) -> Option<(String, Option<i64>)> {
    const SETTLE_SECONDS: i64 = 30;
    if s.restarting.unwrap_or(false) {
        return Some(match s.exit_code {
            // A server that keeps exiting cleanly is still down.
            Some(0) | None => ("dead".into(), s.exit_code),
            code => ("exited".into(), code),
        });
    }
    if s.running.unwrap_or(false) {
        let settling = restart_count > 0
            && s.started_at
                .as_deref()
                .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
                .is_some_and(|t| (now - t.to_utc()).num_seconds() < SETTLE_SECONDS);
        return (!settling).then(|| ("running".into(), s.exit_code));
    }
    let status = if s.paused.unwrap_or(false) {
        "paused"
    } else if s.dead.unwrap_or(false) {
        "dead"
    } else {
        "exited"
    };
    Some((status.into(), s.exit_code))
}

/// Extract a user-facing reason string from a Docker API error.
pub fn create_error_reason(err: &BollardError) -> String {
    match err {
        BollardError::DockerResponseServerError {
            status_code,
            message,
        } => {
            format!("Docker error ({status_code}): {message}")
        }
        other => format!("Docker error: {other}"),
    }
}

// ---------------------------------------------------------------------------
// networks
// ---------------------------------------------------------------------------

pub async fn network_id(docker: &Docker, name: &str) -> Option<String> {
    docker
        .inspect_network(name, None::<InspectNetworkOptions>)
        .await
        .ok()
        .and_then(|n| n.id)
}

/// Create a bridge network if missing. All runway networks carry the
/// `runway.managed` label plus caller-provided labels.
pub async fn ensure_network(
    docker: &Docker,
    name: &str,
    mut labels: HashMap<String, String>,
) -> Result<()> {
    if network_id(docker, name).await.is_some() {
        return Ok(());
    }
    labels.insert("runway.managed".into(), "true".into());
    match docker
        .create_network(NetworkCreateRequest {
            name: name.to_string(),
            driver: Some("bridge".to_string()),
            labels: Some(labels),
            ..Default::default()
        })
        .await
    {
        Ok(_) => Ok(()),
        // Concurrent deploys race the check above — someone else won.
        Err(e) if network_id(docker, name).await.is_some() => {
            let _ = e;
            Ok(())
        }
        Err(e) if e.to_string().contains("address pools") => Err(anyhow::anyhow!(
            "Docker has no free network subnets left. Each running deployment uses one; \
             widen `default-address-pools` in /etc/docker/daemon.json \
             (docs/self-hosting.md, \"Docker network pools\")"
        )),
        Err(e) => Err(e.into()),
    }
}

/// Remove the network when nothing but Traefik (or nothing) remains
/// attached — mirrors `_remove_deployment_network`.
pub async fn remove_network_if_empty(docker: &Docker, name: &str) -> Result<()> {
    let Some(id) = network_id(docker, name).await else {
        return Ok(());
    };
    let net = docker
        .inspect_network(name, None::<InspectNetworkOptions>)
        .await?;
    let containers = net.containers.unwrap_or_default();
    let traefik = traefik_container_id(docker).await;
    let removable = containers.keys().all(|cid| Some(cid) == traefik.as_ref());
    if removable {
        docker.remove_network(&id).await.or_else(
            |e| {
                if is_not_found(&e) {
                    Ok(())
                } else {
                    Err(e)
                }
            },
        )?;
    }
    Ok(())
}

/// True when the network has containers other than this process's own
/// container attached.
pub async fn network_has_deployments(docker: &Docker, name: &str) -> Result<bool> {
    let net = docker
        .inspect_network(name, None::<InspectNetworkOptions>)
        .await?;
    let containers = net.containers.unwrap_or_default();
    let self_id = self_container_id();
    Ok(containers.keys().any(|cid| {
        self_id
            .as_deref()
            .map(|s| !cid.starts_with(s))
            .unwrap_or(true)
    }))
}

// ---------------------------------------------------------------------------
// containers
// ---------------------------------------------------------------------------

/// Label from an inspect response.
pub fn container_label(info: &ContainerInspectResponse, key: &str) -> Option<String> {
    info.config.as_ref()?.labels.as_ref()?.get(key).cloned()
}

/// Id of the container running this process (hostname == short id on
/// Docker), or None outside a container.
pub fn self_container_id() -> Option<String> {
    let hostname = std::fs::read_to_string("/etc/hostname")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    Some(hostname)
}

/// Id of a running service container (e.g. "traefik") by name match.
/// Exact container name wins over compose suffix variants, and suffix
/// matches win over substring matches so an unrelated container such as
/// `rwqa-traefik` cannot shadow the instance's own `traefik`.
pub async fn service_container_id(docker: &Docker, name: &str) -> Option<String> {
    let containers = docker
        .list_containers(Some(ListContainersOptions {
            all: false,
            ..Default::default()
        }))
        .await
        .ok()?;
    let mut best: Option<(u8, String)> = None;
    for c in containers {
        let names = c.names.clone().unwrap_or_default();
        for raw in names {
            let n = raw.trim_start_matches('/');
            let rank = if n == name {
                0
            } else if n.ends_with(&format!("-{name}-1")) || n.ends_with(&format!("-{name}")) {
                1
            } else if n.contains(name) {
                2
            } else {
                continue;
            };
            if best.as_ref().is_none_or(|(r, _)| rank < *r) {
                if let Some(id) = c.id.clone() {
                    best = Some((rank, id));
                }
            }
        }
    }
    best.map(|(_, id)| id)
}

/// Id of the running Traefik container.
pub async fn traefik_container_id(docker: &Docker) -> Option<String> {
    if let Some(id) = service_container_id(docker, "traefik").await {
        return Some(id);
    }
    let filters = HashMap::from([("label".to_string(), vec!["traefik.enable=true".to_string()])]);
    let containers = docker
        .list_containers(Some(ListContainersOptions {
            all: false,
            filters: Some(filters),
            ..Default::default()
        }))
        .await
        .ok()?;
    containers.into_iter().next()?.id
}

/// Pull an image, draining the progress stream. Cheap when cached.
pub async fn pull_image(docker: &Docker, image: &str) -> Result<()> {
    use futures::StreamExt;
    // Digest references (`repo:tag@sha256:...` or `repo@sha256:...`) are a
    // single fromImage value; splitting on ':' would corrupt them.
    let (from, tag) = if image.contains('@') {
        (image.to_string(), None)
    } else {
        let (from, tag) = image.rsplit_once(':').unwrap_or((image, "latest"));
        (from.to_string(), Some(tag.to_string()))
    };
    let mut stream = docker.create_image(
        Some(CreateImageOptions {
            from_image: Some(from),
            tag,
            ..Default::default()
        }),
        None,
        None,
    );
    while let Some(res) = stream.next().await {
        let info = res?;
        if let Some(err) = info.error_detail.and_then(|d| d.message) {
            anyhow::bail!(err);
        }
    }
    Ok(())
}

/// Remove a container by name if it exists. Returns true when one was
/// removed. Missing containers are not an error.
pub async fn remove_container_if_exists(docker: &Docker, name: &str) -> crate::Result<bool> {
    match docker
        .inspect_container(name, None::<InspectContainerOptions>)
        .await
    {
        Ok(_) => {
            let _ = docker
                .stop_container(name, None::<StopContainerOptions>)
                .await;
            match docker
                .remove_container(
                    name,
                    Some(RemoveContainerOptions {
                        force: true,
                        ..Default::default()
                    }),
                )
                .await
            {
                Ok(()) => Ok(true),
                Err(e) if is_not_found(&e) => Ok(false),
                Err(e) => Err(e.into()),
            }
        }
        Err(e) if is_not_found(&e) => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// Create a container, removing any stale container with the same name
/// first (idempotent after a worker retry). Does not start it. Every
/// container created here carries the `runway.managed` label.
pub async fn create_or_replace_container(
    docker: &Docker,
    name: &str,
    mut body: ContainerCreateBody,
) -> crate::Result<String> {
    ensure_managed_label(&mut body);
    let _ = remove_container_if_exists(docker, name).await?;
    let created = docker
        .create_container(
            Some(CreateContainerOptions {
                name: Some(name.to_string()),
                ..Default::default()
            }),
            body,
        )
        .await?;
    Ok(created.id)
}

pub fn label_filter(label: &str, value: &str) -> HashMap<String, Vec<String>> {
    HashMap::from([("label".to_string(), vec![format!("{label}={value}")])])
}

/// Remove every labelled volume matching `label=value` on one daemon.
/// In-use volumes fail to remove and are skipped; returns removed count.
pub async fn remove_volumes_with_label(
    docker: &Docker,
    label: &str,
    value: &str,
) -> crate::Result<usize> {
    let list = docker
        .list_volumes(Some(ListVolumesOptions {
            filters: Some(label_filter(label, value)),
        }))
        .await?;
    let mut removed = 0;
    for volume in list.volumes.unwrap_or_default() {
        if docker
            .remove_volume(
                &volume.name,
                Some(bollard::query_parameters::RemoveVolumeOptions { force: false }),
            )
            .await
            .is_ok()
        {
            removed += 1;
        }
    }
    Ok(removed)
}

/// Connect a container to a network with optional aliases. No-ops when
/// either side is missing — mirrors the defensive style of the Python
/// helpers.
pub async fn connect_to_network(
    docker: &Docker,
    container: Option<&str>,
    network: Option<&str>,
) -> Result<()> {
    let (Some(container), Some(network)) = (container, network) else {
        return Ok(());
    };
    // Attach is load-bearing so real failures propagate, but the benign
    // states devpush tolerates must not retry the caller: already
    // attached (403 "already exists") and 409 conflict are success.
    docker
        .connect_network(
            network,
            NetworkConnectRequest {
                container: container.to_string(),
                endpoint_config: Some(EndpointSettings::default()),
            },
        )
        .await
        .or_else(|e| {
            let benign = is_not_found(&e)
                || matches!(
                    e,
                    BollardError::DockerResponseServerError {
                        status_code: 409,
                        ..
                    }
                )
                || (matches!(
                    e,
                    BollardError::DockerResponseServerError {
                        status_code: 403,
                        ..
                    }
                ) && e.to_string().contains("already exists"));
            if benign {
                Ok(())
            } else {
                Err(e)
            }
        })?;
    Ok(())
}

/// Disconnect a container from a network (force). No-ops on missing
/// args or a 404.
pub async fn disconnect_from_network(
    docker: &Docker,
    container: Option<&str>,
    network: Option<&str>,
) -> Result<()> {
    let (Some(container), Some(network)) = (container, network) else {
        return Ok(());
    };
    // Detach is best-effort cleanup: the container may already be gone or
    // never connected (deploy failed before the edge attach). devpush
    // tolerates 404/409 and warns on the rest — a failed detach must not
    // retry the whole `fail_deployment` job.
    if let Err(e) = docker
        .disconnect_network(
            network,
            NetworkDisconnectRequest {
                container: container.to_string(),
                force: Some(true),
            },
        )
        .await
    {
        let benign = is_not_found(&e)
            || matches!(
                e,
                BollardError::DockerResponseServerError {
                    status_code: 409,
                    ..
                }
            )
            || e.to_string().contains("is not connected to network");
        if !benign {
            tracing::warn!("failed to detach {container} from {network}: {e}");
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// remote nodes
// ---------------------------------------------------------------------------

/// Host port range published on remote nodes for app traffic.
/// Traefik load-balances to `node.host:port`.
pub const REMOTE_PORT_START: i32 = 49152;
pub const REMOTE_PORT_END: i32 = 49651;

/// Docker client for a remote node — `None` when the node is gone,
/// disabled, or unreachable at connect time.
pub async fn node_client(
    db: &sqlx::PgPool,
    node_id: &str,
    crypto: &crate::crypto::Crypto,
) -> Option<Docker> {
    let node: crate::models::RemoteNode = sqlx::query_as("SELECT * FROM remote_node WHERE id = $1")
        .bind(node_id)
        .fetch_optional(db)
        .await
        .ok()
        .flatten()?;
    if node.status != "online" || node.is_local() {
        return None;
    }
    node_docker_client(&node, crypto).ok()
}

/// Client for one node honoring its stored mTLS material: all three PEMs
/// present → `connect_with_ssl`, otherwise plain `docker_client`. Stored
/// material is `enc:v1:`-encrypted since 0023; legacy plaintext rows still
/// read until they're rewritten.
pub fn node_docker_client(
    node: &crate::models::RemoteNode,
    crypto: &crate::crypto::Crypto,
) -> Result<Docker> {
    let (Some(ca), Some(cert), Some(key)) = (&node.tls_ca, &node.tls_cert, &node.tls_key) else {
        return docker_client(&node.docker_url);
    };
    let ca = crypto.decrypt_field(ca)?;
    let cert = crypto.decrypt_field(cert)?;
    let key = crypto.decrypt_field(key)?;
    // bollard's ssl feature is providerless: install ring once or
    // `ClientConfig::builder()` panics on first connect.
    static CRYPTO: std::sync::Once = std::sync::Once::new();
    CRYPTO.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    let dir = std::env::temp_dir().join(format!("runway-node-tls-{}", node.id));
    std::fs::create_dir_all(&dir)?;
    write_pem(&dir.join("ca.pem"), &ca)?;
    write_pem(&dir.join("cert.pem"), &cert)?;
    write_pem(&dir.join("key.pem"), &key)?;
    Docker::connect_with_ssl(
        &node.docker_url,
        &dir.join("key.pem"),
        &dir.join("cert.pem"),
        &dir.join("ca.pem"),
        120,
        bollard::API_DEFAULT_VERSION,
    )
    .map_err(Into::into)
}

/// Write PEM material with owner-only permissions (key files are
/// regenerated from the DB on each call, so contents stay in sync).
#[cfg(unix)]
fn write_pem(path: &std::path::Path, pem: &str) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?
        .write_all(pem.as_bytes())?;
    Ok(())
}

/// First host port in `REMOTE_PORT_START..=REMOTE_PORT_END` not
/// published by any container on this daemon.
pub async fn alloc_remote_port(docker: &Docker) -> anyhow::Result<i32> {
    let containers = docker
        .list_containers(Some(ListContainersOptions {
            all: true,
            ..Default::default()
        }))
        .await?;
    let used: std::collections::HashSet<u16> = containers
        .iter()
        .flat_map(|c| c.ports.clone().unwrap_or_default())
        .filter_map(|p| p.public_port)
        .collect();
    (REMOTE_PORT_START..=REMOTE_PORT_END)
        .find(|p| !used.contains(&(*p as u16)))
        .ok_or_else(|| {
            anyhow::anyhow!(
                "remote node: no free publish port in {REMOTE_PORT_START}-{REMOTE_PORT_END}"
            )
        })
}

/// One-shot resource snapshot for a running container.
#[derive(Debug, Clone, Copy)]
pub struct StatsSnapshot {
    pub cpu_pct: f64,
    pub mem_used: u64,
    pub mem_limit: u64,
    pub net_rx: u64,
    pub net_tx: u64,
    pub pids: u64,
}

/// `docker stats --no-stream` equivalent. None when the container is
/// gone or the stats call fails/times out (8s).
pub async fn stats_snapshot(docker: &Docker, container_id: &str) -> Option<StatsSnapshot> {
    use futures::StreamExt;

    let mut stream = docker.stats(
        container_id,
        Some(StatsOptions {
            stream: false,
            one_shot: true,
        }),
    );
    let frame = tokio::time::timeout(std::time::Duration::from_secs(8), stream.next())
        .await
        .ok()
        .flatten()?;
    let s = frame.ok()?;

    let cpu = s.cpu_stats.as_ref();
    let precpu = s.precpu_stats.as_ref();
    let total = cpu
        .and_then(|c| c.cpu_usage.as_ref())
        .and_then(|u| u.total_usage)
        .unwrap_or(0);
    let pre_total = precpu
        .and_then(|c| c.cpu_usage.as_ref())
        .and_then(|u| u.total_usage)
        .unwrap_or(0);
    let cpu_delta = total.saturating_sub(pre_total);
    let sys_delta = cpu
        .and_then(|c| c.system_cpu_usage)
        .unwrap_or(0)
        .saturating_sub(precpu.and_then(|c| c.system_cpu_usage).unwrap_or(0));
    let ncpu = cpu
        .and_then(|c| c.online_cpus)
        .map(u64::from)
        .or_else(|| {
            cpu.and_then(|c| c.cpu_usage.as_ref())
                .and_then(|u| u.percpu_usage.as_ref())
                .map(|p| p.len() as u64)
        })
        .unwrap_or(1)
        .max(1);
    let cpu_pct = if sys_delta > 0 {
        (cpu_delta as f64 / sys_delta as f64) * ncpu as f64 * 100.0
    } else {
        0.0
    };
    let mem = s.memory_stats.as_ref();
    // Page cache counts toward cgroup usage — v1 calls it `cache`,
    // v2 `inactive_file`. Subtract so the number reads like RSS.
    let cache = mem
        .and_then(|m| m.stats.as_ref())
        .and_then(|st| st.get("inactive_file").or_else(|| st.get("cache")))
        .copied()
        .unwrap_or(0);
    let mut rx = 0u64;
    let mut tx = 0u64;
    if let Some(nets) = &s.networks {
        for n in nets.values() {
            rx += n.rx_bytes.unwrap_or(0);
            tx += n.tx_bytes.unwrap_or(0);
        }
    }
    Some(StatsSnapshot {
        cpu_pct,
        mem_used: mem.and_then(|m| m.usage).unwrap_or(0).saturating_sub(cache),
        mem_limit: mem.and_then(|m| m.limit).unwrap_or(0),
        net_rx: rx,
        net_tx: tx,
        pids: s.pids_stats.as_ref().and_then(|p| p.current).unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(running: bool, restarting: bool, exit: i64, started_secs_ago: i64) -> ContainerState {
        ContainerState {
            running: Some(running),
            restarting: Some(restarting),
            exit_code: Some(exit),
            started_at: Some(
                (chrono::Utc::now() - chrono::Duration::seconds(started_secs_ago)).to_rfc3339(),
            ),
            ..Default::default()
        }
    }

    fn observe(s: &ContainerState, restarts: i64) -> Option<String> {
        observe_state(s, restarts, chrono::Utc::now()).map(|(status, _)| status)
    }

    #[test]
    fn restart_loop_is_never_reported_as_running() {
        // docker sets both flags while it waits out the backoff.
        assert_eq!(observe(&state(true, true, 2, 1), 9).unwrap(), "exited");
        assert_eq!(observe(&state(true, true, 0, 1), 9).unwrap(), "dead");
        // Between attempts: no verdict, the previous observation stands.
        assert_eq!(observe(&state(true, false, 0, 1), 9), None);
        // Recovered.
        assert_eq!(observe(&state(true, false, 0, 90), 9).unwrap(), "running");
        // First start is running at once.
        assert_eq!(observe(&state(true, false, 0, 1), 0).unwrap(), "running");
        assert_eq!(observe(&state(false, false, 1, 90), 0).unwrap(), "exited");
    }

    #[test]
    fn crash_loop_needs_repeated_failures() {
        assert!(!is_crash_looping(&state(true, true, 1, 1), 1));
        assert!(is_crash_looping(&state(true, true, 1, 1), 3));
        assert!(!is_crash_looping(&state(true, false, 0, 1), 5));
    }

    #[test]
    fn deployment_container_names_are_runway_prefixed_and_legacy_names_are_known() {
        let id = "0123456789abcdef0123456789abcdef";
        assert_eq!(deployment_container_name(id), "runway-dep-0123456789ab");
        assert_eq!(build_container_name(id), "runway-build-0123456789ab");
        assert_eq!(fetch_container_name(id), "runway-fetch-0123456789ab");
        assert_eq!(legacy_deployment_container_name(id), "runner-0123456");
        assert_eq!(legacy_build_container_name(id), "runner-0123456-build");
        assert_eq!(legacy_fetch_container_name(id), "runner-0123456-fetch");
        // Short ids must not panic.
        assert_eq!(deployment_container_name("abc"), "runway-dep-abc");
        assert_eq!(legacy_deployment_container_name("abc"), "runner-abc");
    }

    #[test]
    fn workload_labels_mark_role_and_managed_state() {
        let labels = workload_labels(ROLE_DEPLOYMENT);
        assert_eq!(labels["runway.managed"], "true");
        assert_eq!(labels["runway.role"], "deployment");
        assert_eq!(labels["com.runway.role"], "deployment");
    }

    #[test]
    fn legacy_serve_containers_count_as_deployments_but_build_fetch_do_not() {
        assert!(is_deployment_container(None));
        let legacy = HashMap::from([("runway.deployment_id".to_string(), "d1".into())]);
        assert!(is_deployment_container(Some(&legacy)));
        let serve = workload_labels(ROLE_DEPLOYMENT);
        assert!(is_deployment_container(Some(&serve)));
        assert!(!is_deployment_container(Some(&workload_labels(ROLE_BUILD))));
        assert!(!is_deployment_container(Some(&workload_labels(ROLE_FETCH))));
    }

    #[test]
    fn label_filter_shape_matches_docker_api() {
        let filters = label_filter("runway.project_id", "proj123");
        assert_eq!(filters["label"], vec!["runway.project_id=proj123"]);
    }

    #[test]
    fn production_compose_rotates_logs_and_sets_no_new_privileges() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let prod = std::fs::read_to_string(root.join("compose/production.yml")).unwrap();
        assert_eq!(prod.matches("logging: *default-logging").count(), 4);
        assert!(prod.contains("max-size: \"10m\""));
        assert!(prod.contains("max-file: \"5\""));
        assert!(prod.contains("security_opt:\n      - no-new-privileges:true"));
        assert!(!prod.contains("EXEC: 1"));
        let dev = std::fs::read_to_string(root.join("compose/development.yml")).unwrap();
        assert_eq!(dev.matches("logging: *default-logging").count(), 4);
        assert!(!dev.contains("EXEC: 1"));
        let uninstall = std::fs::read_to_string(root.join("scripts/uninstall.sh")).unwrap();
        assert!(uninstall.contains("label=runway.deployment_id"));
    }

    #[test]
    fn create_body_gets_managed_label_and_role_survives() {
        let mut body = ContainerCreateBody {
            labels: Some(workload_labels(ROLE_BUILD)),
            ..Default::default()
        };
        ensure_managed_label(&mut body);
        let labels = body.labels.unwrap();
        assert_eq!(labels["runway.managed"], "true");
        assert_eq!(labels["runway.role"], "build");
        assert_eq!(labels["com.runway.role"], "build");
        let mut empty = ContainerCreateBody::default();
        ensure_managed_label(&mut empty);
        assert_eq!(empty.labels.unwrap()["runway.managed"], "true");
    }
}
