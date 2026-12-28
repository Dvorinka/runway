//! Deployment service — port of services/deployment.py.
//!
//! Covers creation, status transitions (with event emission), alias
//! management, env-var flattening, cancel/skip/rollback, and job enqueue.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use bollard::Docker;
use chrono::{Duration, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::config::Settings;
use crate::crypto::Crypto;
use crate::docker as dkr;
use crate::error::{Error, Result};
use crate::events::EventBus;
use crate::models::{Alias, Deployment, Project};
use crate::service::ServiceTokenMaterial;
use crate::slugify::{branch_slug, token_hex};
use crate::traefik;

pub const EDGE_NETWORK_PREFIX: &str = "runway_edge_";
pub const WORKSPACE_NETWORK_PREFIX: &str = "runway_ws_";
pub const BUILD_NETWORK_PREFIX: &str = "runway_build_";

pub fn edge_network_name(deployment_id: &str) -> String {
    format!("{EDGE_NETWORK_PREFIX}{deployment_id}")
}

pub fn workspace_network_name(team_id: &str) -> String {
    format!("{WORKSPACE_NETWORK_PREFIX}{team_id}")
}

/// Per-deployment egress-only network for throwaway build/fetch
/// containers. Isolates builds from the team workspace network and from
/// each other while still giving them outbound package registry access.
pub fn build_network_name(deployment_id: &str) -> String {
    format!("{BUILD_NETWORK_PREFIX}{deployment_id}")
}

/// Commit info passed at creation — normalized shape used by
/// webhooks and manual deploys.
#[derive(Debug, Clone)]
pub struct CommitInfo {
    pub sha: String,
    pub message: String,
    pub author: String,
    pub timestamp: Option<String>,
}

impl CommitInfo {
    pub fn to_meta(&self) -> Value {
        json!({
            "sha": self.sha,
            "author": self.author,
            "message": self.message,
            "timestamp": self.timestamp,
        })
    }
}

/// Resolve `branch`'s head commit through the project's provider —
/// GitHub installation tokens for github/GHE, stored connection
/// tokens for gitea/gitlab. Shared by API routes and the cron tick.
pub async fn resolve_commit(
    db: &PgPool,
    crypto: &Crypto,
    github: Option<&crate::github::GithubService>,
    project: &Project,
    branch: &str,
) -> Result<CommitInfo> {
    match project.repo_provider.as_str() {
        "github" | "github_enterprise" => {
            let gh =
                github.ok_or_else(|| Error::Validation("GitHub App is not configured".into()))?;
            let installation_id = project
                .github_installation_id
                .ok_or_else(|| Error::Validation("project has no GitHub installation".into()))?;
            let token = gh.installation_token(db, crypto, installation_id).await?;
            let commit = gh
                .latest_commit(&token, &project.repo_full_name, branch)
                .await?;
            Ok(CommitInfo {
                sha: commit["sha"].as_str().unwrap_or_default().to_string(),
                message: commit["commit"]["message"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string(),
                author: commit["commit"]["author"]["name"]
                    .as_str()
                    .or_else(|| commit["author"]["login"].as_str())
                    .unwrap_or_default()
                    .to_string(),
                timestamp: commit["commit"]["author"]["date"]
                    .as_str()
                    .map(String::from),
            })
        }
        p @ ("gitea" | "forgejo" | "gitlab" | "bitbucket") => {
            let conn_id = match p {
                "gitea" | "forgejo" => project.gitea_connection_id,
                "gitlab" => project.gitlab_connection_id,
                _ => project.bitbucket_connection_id,
            }
            .ok_or_else(|| Error::Validation(format!("project has no {p} connection")))?;
            let conn = crate::git_providers::connection(db, crypto, p, conn_id)
                .await?
                .ok_or_else(|| Error::Validation(format!("{p} connection not found")))?;
            let (owner, repo) = project
                .repo_full_name
                .rsplit_once('/')
                .ok_or_else(|| Error::Validation("invalid repo_full_name".into()))?;
            let commit = crate::git_providers::Client::new(p, conn)
                .latest_commit(owner, repo, branch)
                .await?
                .ok_or_else(|| {
                    Error::Validation(format!("branch '{branch}' not found on remote"))
                })?;
            Ok(CommitInfo {
                sha: commit.sha,
                message: commit.message,
                author: commit.author,
                timestamp: commit.timestamp,
            })
        }
        other => Err(Error::Validation(format!(
            "repo provider '{other}' not supported"
        ))),
    }
}

static JOB_NOTIFY: OnceLock<Arc<tokio::sync::Notify>> = OnceLock::new();

/// Process-wide job wake signal shared by the API and worker loops.
pub fn job_notify() -> Arc<tokio::sync::Notify> {
    JOB_NOTIFY
        .get_or_init(|| Arc::new(tokio::sync::Notify::new()))
        .clone()
}

pub async fn enqueue(db: &PgPool, kind: &str, payload: Value, defer_seconds: i64) -> Result<i64> {
    let run_at = Utc::now() + Duration::seconds(defer_seconds);
    let (id,): (i64,) =
        sqlx::query_as("INSERT INTO job (kind, payload, run_at) VALUES ($1, $2, $3) RETURNING id")
            .bind(kind)
            .bind(payload)
            .bind(run_at)
            .fetch_one(db)
            .await?;
    if defer_seconds <= 0 {
        job_notify().notify_one();
    }
    Ok(id)
}

/// Fingerprint the build inputs of a deployment: source commit, branch,
/// provider/repo, resolved runner image, user env values, and config
/// (minus per-deploy metadata). Identical key => a previous successful
/// deployment's artifact/image can be reused without rebuilding.
pub fn build_fingerprint(
    deployment: &Deployment,
    project: &Project,
    runner_image: &str,
    config: &Value,
    env: &[(String, String)],
) -> String {
    use sha2::Digest;
    let mut h = sha2::Sha256::new();
    let mut feed = |label: &str, value: &str| {
        h.update((label.len() as u64).to_le_bytes());
        h.update(label.as_bytes());
        h.update((value.len() as u64).to_le_bytes());
        h.update(value.as_bytes());
    };
    feed("sha", &deployment.commit_sha);
    feed("branch", &deployment.branch);
    feed("provider", &deployment.repo_provider);
    feed("repo", &deployment.repo_full_name);
    feed("project", &project.id);
    feed("runner", runner_image);
    feed("environment", &deployment.environment_id);
    let mut cfg = config.clone();
    if let Some(obj) = cfg.as_object_mut() {
        for k in [
            "artifact_bytes",
            "image_bytes",
            "kern_run_id",
            "build_key",
            "built_image",
            "source_archive",
            "container_name",
        ] {
            obj.remove(k);
        }
    }
    feed("config", &serde_json::to_string(&cfg).unwrap_or_default());
    let mut pairs: Vec<(&String, &String)> = env.iter().map(|(k, v)| (k, v)).collect();
    pairs.sort_by(|a, b| a.0.cmp(b.0).then(a.1.cmp(b.1)));
    for (k, v) in pairs {
        feed("env:k", k);
        feed("env:v", v);
    }
    hex::encode(&h.finalize()[..16])
}

/// Return any currently in-flight deployment for `project` + `branch`'s
/// resolved environment, if one exists.
pub async fn in_flight(db: &PgPool, project: &Project, branch: &str) -> Result<Option<Deployment>> {
    let environment = project
        .environment_for_deploy(branch)
        .ok_or_else(|| Error::Validation(format!("no environment matches branch '{branch}'")))?;
    let existing: Option<Deployment> = sqlx::query_as(
        "SELECT * FROM deployment
         WHERE project_id = $1 AND environment_id = $2
           AND conclusion IS NULL AND status IN ('prepare','deploy')
         ORDER BY created_at DESC
         LIMIT 1",
    )
    .bind(&project.id)
    .bind(&environment.id)
    .fetch_optional(db)
    .await?;
    Ok(existing)
}

/// Create a deployment row + enqueue `start_deployment`.
/// Port of DeploymentService.create (branch→env mapping, config snapshot).
#[allow(clippy::too_many_arguments)]
pub async fn create(
    db: &PgPool,
    bus: &EventBus,
    crypto: &Crypto,
    project: &Project,
    branch: &str,
    commit: &CommitInfo,
    trigger: &str,
    user_id: Option<i64>,
    extra_config: Option<Value>,
) -> Result<Deployment> {
    let environment = project
        .environment_for_deploy(branch)
        .ok_or_else(|| Error::Validation(format!("no environment matches branch '{branch}'")))?;

    // One in-flight deployment per project+environment. A retried upload
    // after an edge 504 would otherwise race two runners on the same env.
    if let Some(existing) = in_flight(db, project, branch).await? {
        return Err(Error::Conflict(format!(
            "deployment {} is already in progress for environment \
             '{}'; wait for it (`runway logs {} --follow`), or cancel it (`runway cancel {}`) and retry",
            existing.id,
            environment.env_scope_slug(),
            existing.id,
            existing.id
        )));
    }

    let mut env_vars = project.env_vars_for(crypto, environment.env_scope_slug())?;
    // Synthetic preview envs inherit their template's vars; vars scoped to
    // the literal "preview" environment override them (Vercel parity).
    if environment.extra.get("template_slug").is_some() {
        for var in project
            .env_vars(crypto)?
            .into_iter()
            .filter(|v| v.environment.as_deref() == Some("preview"))
        {
            env_vars.retain(|v| v.key != var.key);
            env_vars.push(var);
        }
    }
    let env_vars_enc = crypto.encrypt(&serde_json::to_string(&env_vars)?)?;

    let mut config = project.config.clone();
    if let Some(extra) = extra_config {
        if let (Some(base), Some(over)) = (config.as_object_mut(), extra.as_object()) {
            for (k, v) in over {
                base.insert(k.clone(), v.clone());
            }
        }
    }

    let id = token_hex(16);
    sqlx::query(
        "INSERT INTO deployment (
            id, project_id, repo_provider, repo_id, repo_full_name, repo_base_url,
            environment_id, branch, commit_sha, commit_meta, config, env_vars,
            status, trigger, created_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'prepare',$13,$14)",
    )
    .bind(&id)
    .bind(&project.id)
    .bind(&project.repo_provider)
    .bind(project.repo_id.unwrap_or(0))
    .bind(&project.repo_full_name)
    .bind(&project.repo_base_url)
    .bind(&environment.id)
    .bind(branch)
    .bind(&commit.sha)
    .bind(commit.to_meta())
    .bind(&config)
    .bind(&env_vars_enc)
    .bind(trigger)
    .bind(user_id)
    .execute(db)
    .await?;

    let job_id = enqueue(db, "start_deployment", json!({ "deployment_id": id }), 0).await?;
    sqlx::query("UPDATE deployment SET job_id = $1 WHERE id = $2")
        .bind(job_id.to_string())
        .bind(&id)
        .execute(db)
        .await?;

    publish_update(bus, &project.id, &id, "prepare");

    get(db, &id)
        .await?
        .ok_or_else(|| Error::NotFound("deployment".into()))
}

pub async fn get(db: &PgPool, id: &str) -> Result<Option<Deployment>> {
    Ok(
        sqlx::query_as::<_, Deployment>("SELECT * FROM deployment WHERE id = $1")
            .bind(id)
            .fetch_optional(db)
            .await?,
    )
}

pub async fn get_project(db: &PgPool, id: &str) -> Result<Option<Project>> {
    Ok(
        sqlx::query_as::<_, Project>("SELECT * FROM project WHERE id = $1")
            .bind(id)
            .fetch_optional(db)
            .await?,
    )
}

/// Patch status fields + emit a project-scoped event.
/// Port of DeploymentService.update_status.
#[allow(clippy::too_many_arguments)]
pub async fn update_status(
    db: &PgPool,
    bus: &EventBus,
    deployment_id: &str,
    status: Option<&str>,
    conclusion: Option<&str>,
    error: Option<Value>,
    container_status: Option<&str>,
) -> Result<()> {
    if status.is_none() && conclusion.is_none() && error.is_none() && container_status.is_none() {
        return Ok(());
    }
    // One statement, one row-lock hold, one WAL flush — under concurrent
    // deploys the 4-statement version held the row lock across multiple
    // round-trips and stalled the deployment-observer UPDATE (>1s).
    sqlx::query(
        "UPDATE deployment SET
         status = COALESCE($2::text, status),
         conclusion = COALESCE($3::text, conclusion),
         concluded_at = CASE WHEN $3 IS NULL THEN concluded_at ELSE now() END,
         error = COALESCE($4::jsonb, error),
         container_status = COALESCE($5::text, container_status)
         WHERE id = $1",
    )
    .bind(deployment_id)
    .bind(status)
    .bind(conclusion)
    .bind(error)
    .bind(container_status)
    .execute(db)
    .await?;

    if let Some(dep) = get(db, deployment_id).await? {
        let value = conclusion.or(status).unwrap_or_default();
        bus.publish(
            &format!("project:{}:updates", dep.project_id),
            &json!({
                "event_type": "deployment_status_update",
                "project_id": dep.project_id,
                "deployment_id": dep.id,
                "deployment_status": value,
                "timestamp": Utc::now().to_rfc3339(),
            }),
        );
        bus.wake_tower("deployments");
    }
    Ok(())
}

fn publish_update(bus: &EventBus, project_id: &str, deployment_id: &str, status: &str) {
    bus.publish(
        &format!("project:{project_id}:updates"),
        &json!({
            "event_type": "deployment_status_update",
            "project_id": project_id,
            "deployment_id": deployment_id,
            "deployment_status": status,
            "timestamp": Utc::now().to_rfc3339(),
        }),
    );
    bus.wake_tower("deployments");
}

/// Subdomain map for a deployment — port of get_alias_domains.
pub fn alias_domains(
    deployment: &Deployment,
    project: &Project,
    settings: &Settings,
) -> HashMap<String, String> {
    let slug = project.slug.clone().unwrap_or_else(|| project.id.clone());
    let mut v = HashMap::new();

    if !deployment.branch.is_empty() {
        let sanitized = branch_slug(&deployment.branch);
        if !sanitized.is_empty() {
            let sub = format!("{slug}-branch-{sanitized}");
            // Optional staging base (`config.preview_domain`): branch
            // previews live at <slug>-branch-<x>.<preview> instead of the
            // shared deploy domain. Must be a bare domain; anything else
            // falls back to the default.
            let preview_base = project
                .config
                .get("preview_domain")
                .and_then(|d| d.as_str())
                .map(str::trim)
                .filter(|d| {
                    !d.is_empty()
                        && !d.contains("://")
                        && !d.contains('/')
                        && !d.chars().any(|c| c.is_whitespace())
                        && d.contains('.')
                });
            let (domain, url) = match preview_base {
                Some(base) => (
                    format!("{sub}.{base}"),
                    format!("{}://{sub}.{base}", settings.url_scheme),
                ),
                None => (
                    format!("{sub}.{}", settings.deploy_domain),
                    format!(
                        "{}://{}.{}",
                        settings.url_scheme, sub, settings.deploy_domain
                    ),
                ),
            };
            v.insert("branch_subdomain".into(), sub.clone());
            v.insert("branch_domain".into(), domain);
            v.insert("branch_url".into(), url);
        }
    }

    if deployment.environment_id == "prod" {
        v.insert("environment_subdomain".into(), slug.clone());
    } else if let Some(env) = project.environment_by_id(&deployment.environment_id) {
        v.insert(
            "environment_subdomain".into(),
            format!("{slug}-env-{}", env.slug),
        );
    }
    if let Some(sub) = v.get("environment_subdomain").cloned() {
        v.insert(
            "environment_domain".into(),
            format!("{sub}.{}", settings.deploy_domain),
        );
        v.insert(
            "environment_url".into(),
            format!(
                "{}://{}.{}",
                settings.url_scheme, sub, settings.deploy_domain
            ),
        );
    }

    let id_sub = format!("{slug}-env-id-{}", deployment.environment_id);
    v.insert("environment_id_subdomain".into(), id_sub.clone());
    v.insert(
        "environment_id_domain".into(),
        format!("{id_sub}.{}", settings.deploy_domain),
    );
    v.insert(
        "environment_id_url".into(),
        format!(
            "{}://{}.{}",
            settings.url_scheme, id_sub, settings.deploy_domain
        ),
    );

    v
}

/// Runner env vars for a deployment — port of get_runtime_env_vars
/// with the DEVPUSH_ prefix renamed RUNWAY_.
pub fn runtime_env_vars(
    deployment: &Deployment,
    project: &Project,
    settings: &Settings,
    crypto: &Crypto,
    service_tokens: Option<&ServiceTokenMaterial>,
) -> Result<Vec<(String, String)>> {
    // Fork-PR builds run untrusted code — withhold project env vars
    // (Vercel parity: forks get no project env). Only RUNWAY_* system
    // vars reach the container.
    let fork = deployment.config.get("pr_fork") == Some(&json!(true));
    let mut vars: HashMap<String, String> = if fork {
        HashMap::new()
    } else {
        deployment
            .env_vars(crypto)?
            .into_iter()
            .map(|v| (v.key, v.value))
            .collect()
    };

    let env_slug = project
        .environment_by_id(&deployment.environment_id)
        .map(|e| e.slug)
        .unwrap_or_else(|| deployment.environment_id.clone());
    let aliases = alias_domains(deployment, project, settings);

    let mut runtime = HashMap::from([
        ("RUNWAY".into(), "true".into()),
        (
            "RUNWAY_URL".into(),
            deployment.url(&project.slug.clone().unwrap_or_default(), settings),
        ),
        (
            "RUNWAY_DOMAIN".into(),
            deployment.hostname(&project.slug.clone().unwrap_or_default(), settings),
        ),
        ("RUNWAY_TEAM_ID".into(), project.team_id.clone()),
        ("RUNWAY_PROJECT_ID".into(), project.id.clone()),
        ("RUNWAY_ENVIRONMENT".into(), env_slug),
        ("RUNWAY_DEPLOYMENT_ID".into(), deployment.id.clone()),
        (
            "RUNWAY_DEPLOYMENT_CREATED_AT".into(),
            deployment.created_at.to_rfc3339(),
        ),
        (
            "RUNWAY_GIT_PROVIDER".into(),
            deployment.repo_provider.clone(),
        ),
        (
            "RUNWAY_GIT_BASE_URL".into(),
            deployment.repo_base_url.clone(),
        ),
        ("RUNWAY_GIT_REPO".into(), deployment.repo_full_name.clone()),
        ("RUNWAY_GIT_REF".into(), deployment.branch.clone()),
        (
            "RUNWAY_GIT_COMMIT_SHA".into(),
            deployment.commit_sha.clone(),
        ),
        ("PUID".into(), settings.service_uid.to_string()),
        ("PGID".into(), settings.service_gid.to_string()),
        ("PORT".into(), deployment.deployment_port().to_string()),
    ]);

    if let Some(tokens) = service_tokens {
        if !fork {
            runtime.insert("RUNWAY_SERVICE_TOKEN".into(), tokens.secret.clone());
        }
        runtime.insert("RUNWAY_PUBLIC_TOKEN".into(), tokens.publishable.clone());
    }
    if let Some(ip) = &settings.server_ip {
        runtime.insert("RUNWAY_IP".into(), ip.clone());
    }
    if let Some(d) = aliases.get("environment_domain") {
        runtime.insert("RUNWAY_DOMAIN_ENVIRONMENT".into(), d.clone());
    }
    if let Some(u) = aliases.get("environment_url") {
        runtime.insert("RUNWAY_URL_ENVIRONMENT".into(), u.clone());
    }
    if let Some(d) = aliases.get("branch_domain") {
        runtime.insert("RUNWAY_DOMAIN_BRANCH".into(), d.clone());
    }
    if let Some(u) = aliases.get("branch_url") {
        runtime.insert("RUNWAY_URL_BRANCH".into(), u.clone());
    }

    if let Some(author) = deployment
        .commit_meta
        .get("author")
        .and_then(|v| v.as_str())
    {
        runtime.insert("RUNWAY_GIT_COMMIT_AUTHOR".into(), author.to_string());
    }
    if let Some(msg) = deployment
        .commit_meta
        .get("message")
        .and_then(|v| v.as_str())
    {
        runtime.insert("RUNWAY_GIT_COMMIT_MESSAGE".into(), msg.to_string());
    }
    if let Some((owner, repo)) = deployment.repo_full_name.split_once('/') {
        runtime.insert("RUNWAY_GIT_REPO_OWNER".into(), owner.to_string());
        runtime.insert("RUNWAY_GIT_REPO_NAME".into(), repo.to_string());
    }

    for (k, v) in runtime {
        if !v.is_empty() {
            vars.entry(k).or_insert(v);
        }
    }
    Ok(vars.into_iter().collect())
}

/// Alias update_or_create — tracks previous_deployment for prod rollback.
pub async fn alias_update_or_create(
    db: &PgPool,
    subdomain: &str,
    deployment_id: &str,
    r#type: &str,
    value: Option<&str>,
    environment_id: &str,
) -> Result<()> {
    let existing: Option<Alias> = sqlx::query_as("SELECT * FROM alias WHERE subdomain = $1")
        .bind(subdomain)
        .fetch_optional(db)
        .await?;

    if let Some(alias) = existing {
        if alias.deployment_id == deployment_id {
            return Ok(());
        }
        let previous = if r#type == "environment" && environment_id == "prod" {
            Some(alias.deployment_id)
        } else {
            None
        };
        sqlx::query(
            "UPDATE alias SET deployment_id = $1, previous_deployment_id = $2, updated_at = now()
             WHERE subdomain = $3",
        )
        .bind(deployment_id)
        .bind(previous)
        .bind(subdomain)
        .execute(db)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO alias (subdomain, deployment_id, type, value) VALUES ($1,$2,$3,$4)",
        )
        .bind(subdomain)
        .bind(deployment_id)
        .bind(r#type)
        .bind(value)
        .execute(db)
        .await?;
    }
    Ok(())
}

/// Create branch/environment/environment-id aliases for a deployment.
/// Port of setup_aliases.
pub async fn setup_aliases(
    db: &PgPool,
    deployment: &Deployment,
    project: &Project,
    settings: &Settings,
) -> Result<()> {
    let domains = alias_domains(deployment, project, settings);

    if let Some(sub) = domains.get("branch_subdomain") {
        if let Err(e) = alias_update_or_create(
            db,
            sub,
            &deployment.id,
            "branch",
            Some(&deployment.branch),
            &deployment.environment_id,
        )
        .await
        {
            tracing::warn!(error = %e, "failed to create branch alias");
        }
    }
    if let Some(sub) = domains.get("environment_subdomain") {
        if let Err(e) = alias_update_or_create(
            db,
            sub,
            &deployment.id,
            "environment",
            Some(&deployment.environment_id),
            &deployment.environment_id,
        )
        .await
        {
            tracing::warn!(error = %e, "failed to create environment alias");
        }
    }
    if let Some(sub) = domains.get("environment_id_subdomain") {
        if let Err(e) = alias_update_or_create(
            db,
            sub,
            &deployment.id,
            "environment_id",
            Some(&deployment.environment_id),
            &deployment.environment_id,
        )
        .await
        {
            tracing::warn!(error = %e, "failed to create environment-id alias");
        }
    }
    Ok(())
}

/// Cancel a deployment — port of DeploymentService.cancel.
/// Sets conclusion, stops the container, schedules deletion.
pub async fn cancel(
    db: &PgPool,
    bus: &EventBus,
    settings: &Settings,
    docker: &Docker,
    deployment: &Deployment,
) -> Result<()> {
    if deployment.conclusion.is_some() {
        return Err(Error::Validation("deployment already concluded".into()));
    }
    if !["prepare", "deploy"].contains(&deployment.status.as_str()) {
        return Err(Error::Validation(
            "deployment cannot be canceled at this stage".into(),
        ));
    }

    update_status(
        db,
        bus,
        &deployment.id,
        Some("completed"),
        Some("canceled"),
        None,
        None,
    )
    .await?;

    // Stop the serve container plus any throwaway build/fetch container
    // (tagged with the deployment label) so cancel works mid-build.
    let filters = HashMap::from([(
        "label".to_string(),
        vec![format!("runway.deployment_id={}", deployment.id)],
    )]);
    if let Ok(list) = docker
        .list_containers(Some(bollard::query_parameters::ListContainersOptions {
            all: false,
            filters: Some(filters),
            ..Default::default()
        }))
        .await
    {
        for c in list {
            if let Some(id) = c.id {
                let _ = docker
                    .stop_container(&id, None::<bollard::query_parameters::StopContainerOptions>)
                    .await;
            }
        }
    }
    if let Some(container_id) = &deployment.container_id {
        let _ = docker.stop_container(container_id, None).await;
        update_status(db, bus, &deployment.id, None, None, None, Some("stopped")).await?;
    }
    // Always enqueue cleanup: a cancel before the serve container exists
    // still leaves build artifacts, build/fetch helpers, and networks.
    enqueue(
        db,
        "delete_container",
        json!({ "deployment_id": deployment.id }),
        settings.container_delete_grace_seconds as i64,
    )
    .await?;
    let _ = cleanup_edge_network(docker, &deployment.id).await;
    Ok(())
}

/// Skip — mark a pending deployment as skipped without touching containers.
pub async fn skip(db: &PgPool, bus: &EventBus, deployment: &Deployment) -> Result<()> {
    if deployment.conclusion.is_some() {
        return Err(Error::Validation("deployment already concluded".into()));
    }
    if ["finalize", "fail", "completed"].contains(&deployment.status.as_str()) {
        return Err(Error::Validation("deployment already finalizing".into()));
    }
    update_status(
        db,
        bus,
        &deployment.id,
        Some("completed"),
        Some("skipped"),
        None,
        None,
    )
    .await
}

/// Subdomain an environment's alias lives on: prod → `<slug>`, otherwise
/// `<slug>-env-<env.slug>`.
pub(crate) fn environment_subdomain(project: &Project, environment_id: &str) -> Result<String> {
    let slug = project.slug.clone().unwrap_or_else(|| project.id.clone());
    if environment_id == "prod" {
        return Ok(slug);
    }
    let env = project
        .environment_by_id(environment_id)
        .ok_or_else(|| Error::NotFound("environment".into()))?;
    Ok(format!("{slug}-env-{}", env.slug))
}

/// Fetch the alias row an environment currently resolves to. None until a
/// deployment has held the alias.
pub async fn environment_alias(
    db: &PgPool,
    project: &Project,
    environment_id: &str,
) -> Result<Option<Alias>> {
    let subdomain = environment_subdomain(project, environment_id)?;
    sqlx::query_as("SELECT * FROM alias WHERE subdomain = $1")
        .bind(&subdomain)
        .fetch_optional(db)
        .await
        .map_err(Error::from)
}

/// Rollback an environment to its previous deployment — port of rollback.
pub async fn rollback(
    db: &PgPool,
    bus: &EventBus,
    settings: &Settings,
    project: &Project,
    environment_id: &str,
) -> Result<Alias> {
    let alias = environment_alias(db, project, environment_id).await?;
    let Some(alias) = alias else {
        return Err(Error::Validation(
            "no previous deployment to roll back to".into(),
        ));
    };
    let Some(prev) = alias.previous_deployment_id.clone() else {
        return Err(Error::Validation(
            "no previous deployment to roll back to".into(),
        ));
    };

    sqlx::query(
        "UPDATE alias SET deployment_id = $1, previous_deployment_id = $2, updated_at = now()
         WHERE id = $3",
    )
    .bind(&prev)
    .bind(&alias.deployment_id)
    .bind(alias.id)
    .execute(db)
    .await?;

    traefik::update_project_config(db, project, settings, &[]).await?;

    bus.publish(
        &format!("project:{}:updates", project.id),
        &json!({
            "event_type": "deployment_rollback",
            "environment_id": environment_id,
            "deployment_id": prev,
            "previous_deployment_id": alias.deployment_id,
            "timestamp": Utc::now().to_rfc3339(),
        }),
    );
    bus.wake_tower("deployments");

    sqlx::query_as("SELECT * FROM alias WHERE id = $1")
        .bind(alias.id)
        .fetch_one(db)
        .await
        .map_err(Error::from)
}

/// Promote a deployment as current for an environment — port of devpush's
/// (stubbed) `DeploymentService.promote`; Vercel's "Promote to
/// production". The env alias is created when the environment has never
/// been deployed to.
pub async fn promote(
    db: &PgPool,
    bus: &EventBus,
    settings: &Settings,
    project: &Project,
    environment_id: &str,
    deployment: &Deployment,
) -> Result<Alias> {
    if deployment.status != "completed" || deployment.conclusion.as_deref() != Some("succeeded") {
        return Err(Error::Validation(
            "only a successful deployment can be promoted".into(),
        ));
    }
    let subdomain = environment_subdomain(project, environment_id)?;
    let alias = environment_alias(db, project, environment_id).await?;
    if let Some(a) = &alias {
        if a.deployment_id == deployment.id {
            return Ok(a.clone());
        }
    }
    let previous = alias.as_ref().map(|a| a.deployment_id.clone());

    alias_update_or_create(
        db,
        &subdomain,
        &deployment.id,
        "environment",
        Some(environment_id),
        environment_id,
    )
    .await?;

    traefik::update_project_config(db, project, settings, &[]).await?;

    bus.publish(
        &format!("project:{}:updates", project.id),
        &json!({
            "event_type": "deployment_promotion",
            "environment_id": environment_id,
            "deployment_id": deployment.id,
            "previous_deployment_id": previous,
            "timestamp": Utc::now().to_rfc3339(),
        }),
    );
    bus.wake_tower("deployments");

    sqlx::query_as("SELECT * FROM alias WHERE subdomain = $1")
        .bind(&subdomain)
        .fetch_one(db)
        .await
        .map_err(Error::from)
}

/// Remove a deployment's edge network (post stop/delete).
pub async fn cleanup_edge_network(docker: &Docker, deployment_id: &str) -> Result<()> {
    let edge = edge_network_name(deployment_id);
    let traefik_id = dkr::service_container_id(docker, "traefik").await;
    dkr::disconnect_from_network(docker, traefik_id.as_deref(), Some(&edge)).await?;
    let _ = dkr::remove_network_if_empty(docker, &edge).await;
    let _ = dkr::remove_network_if_empty(docker, &build_network_name(deployment_id)).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::test_settings;

    fn deployment(env_id: &str, branch: &str) -> Deployment {
        let now = Utc::now();
        Deployment {
            id: "d0123456789abcdef".into(),
            project_id: "p1".into(),
            repo_provider: "github".into(),
            repo_id: 1,
            repo_full_name: "o/r".into(),
            repo_base_url: "https://github.com".into(),
            environment_id: env_id.into(),
            branch: branch.into(),
            commit_sha: "abc".into(),
            commit_meta: json!({}),
            config: json!({}),
            image: None,
            env_vars: String::new(),
            job_id: None,
            error: None,
            container_id: None,
            container_status: None,
            public_inspect: false,
            observed_status: None,
            observed_exit_code: None,
            observed_at: None,
            observed_reason: None,
            observed_last_seen_at: None,
            observed_missing_count: 0,
            status: "deploy".into(),
            conclusion: None,
            trigger: "user".into(),
            remote_node_id: None,
            remote_port: None,
            created_by_user_id: None,
            created_at: now,
            concluded_at: None,
        }
    }

    fn project() -> Project {
        let now = Utc::now();
        Project {
            id: "p1".into(),
            team_id: "t1".into(),
            name: "proj".into(),
            slug: Some("proj".into()),
            description: String::new(),
            repo_provider: "github".into(),
            repo_id: Some(1),
            repo_full_name: "o/r".into(),
            repo_base_url: "https://github.com".into(),
            repo_branch: "main".into(),
            repo_status: "active".into(),
            github_installation_id: None,
            gitea_connection_id: None,
            gitlab_connection_id: None,
            bitbucket_connection_id: None,
            remote_node_id: None,
            has_avatar: false,
            config: json!({}),
            environments: json!([
                { "id": "prod", "name": "Production", "slug": "production",
                  "branch": "main", "status": "active" },
                { "id": "stg", "name": "Staging", "slug": "staging",
                  "branch": "dev*", "status": "active" },
            ]),
            env_vars: String::new(),
            status: "active".into(),
            created_by_user_id: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn alias_domains_prod() {
        let s = test_settings();
        let d = deployment("prod", "main");
        let m = alias_domains(&d, &project(), &s);
        assert_eq!(m["branch_subdomain"], "proj-branch-main");
        assert_eq!(m["environment_subdomain"], "proj");
        assert_eq!(m["environment_domain"], "proj.deploy.test");
        assert_eq!(m["environment_id_subdomain"], "proj-env-id-prod");
        assert_eq!(m["environment_url"], "https://proj.deploy.test");
    }

    #[test]
    fn alias_domains_nonprod() {
        let s = test_settings();
        let d = deployment("stg", "dev-feat");
        let m = alias_domains(&d, &project(), &s);
        assert_eq!(m["environment_subdomain"], "proj-env-staging");
        assert_eq!(m["environment_id_subdomain"], "proj-env-id-stg");
        assert_eq!(m["branch_domain"], "proj-branch-dev-feat.deploy.test");
    }

    #[test]
    fn alias_domains_preview_domain() {
        let s = test_settings();
        let d = deployment("stg", "dev-feat");
        let mut p = project();
        p.config = serde_json::json!({ "preview_domain": "staging.example.com" });
        let m = alias_domains(&d, &p, &s);
        assert_eq!(
            m["branch_domain"],
            "proj-branch-dev-feat.staging.example.com"
        );
        assert_eq!(
            m["branch_url"],
            "https://proj-branch-dev-feat.staging.example.com"
        );
        // Environment + immutable URLs stay on the deploy domain.
        assert_eq!(m["environment_domain"], "proj-env-staging.deploy.test");
    }

    #[test]
    fn alias_domains_preview_domain_invalid_falls_back() {
        let s = test_settings();
        let d = deployment("stg", "dev-feat");
        let mut p = project();
        p.config = serde_json::json!({ "preview_domain": "https://staging.example.com/x" });
        let m = alias_domains(&d, &p, &s);
        assert_eq!(m["branch_domain"], "proj-branch-dev-feat.deploy.test");
    }

    #[test]
    fn fork_preview_scrubs_project_env() {
        let s = test_settings();
        let crypto = crate::crypto::Crypto::new("test-key").unwrap();
        let mut d = deployment("stg", "dev-feat");
        let vars = vec![crate::models::EnvVar {
            key: "SECRET_DB_PASS".into(),
            value: "hunter2".into(),
            environment: None,
        }];
        d.env_vars = crypto
            .encrypt(&serde_json::to_string(&vars).unwrap())
            .unwrap();
        let p = project();

        let normal: std::collections::HashMap<_, _> = runtime_env_vars(&d, &p, &s, &crypto, None)
            .unwrap()
            .into_iter()
            .collect();
        assert_eq!(
            normal.get("SECRET_DB_PASS").map(String::as_str),
            Some("hunter2")
        );

        d.config = serde_json::json!({ "pr_number": 7, "pr_fork": true });
        let forked: std::collections::HashMap<_, _> = runtime_env_vars(&d, &p, &s, &crypto, None)
            .unwrap()
            .into_iter()
            .collect();
        assert!(!forked.contains_key("SECRET_DB_PASS"));
        assert_eq!(forked.get("RUNWAY").map(String::as_str), Some("true"));
    }

    #[test]
    fn build_fingerprint_ignores_volatile_config_and_env_order() {
        let d = deployment("prod", "main");
        let p = project();
        let cfg = serde_json::json!({"runner":"node-20","build_command":"npm run build","artifact_bytes":12});
        let env = vec![("B".into(), "2".into()), ("A".into(), "1".into())];
        let k1 = build_fingerprint(&d, &p, "node:20", &cfg, &env);
        let cfg2 = serde_json::json!({"runner":"node-20","build_command":"npm run build","artifact_bytes":999,"build_key":"old","built_image":"x","container_name":"runway-dep-old"});
        let env2 = vec![("A".into(), "1".into()), ("B".into(), "2".into())];
        assert_eq!(k1, build_fingerprint(&d, &p, "node:20", &cfg2, &env2));
        let cfg3 = serde_json::json!({"runner":"node-20","build_command":"npm run build 2"});
        assert_ne!(k1, build_fingerprint(&d, &p, "node:20", &cfg3, &env));
        assert_ne!(k1, build_fingerprint(&d, &p, "node:24", &cfg, &env));
    }
}
