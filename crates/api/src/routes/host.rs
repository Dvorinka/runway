//! Host-header project resolution shared by same-origin platform endpoints.

use runway_core::models::{Deployment, Project};

use crate::error::ApiResult;
use crate::state::AppState;

pub(crate) struct ResolvedHost {
    pub project: Project,
    pub deployment: Option<Deployment>,
    pub environment_id: Option<String>,
    pub host_kind: &'static str,
}

/// Resolve the project and serving deployment for `host`: alias subdomain,
/// immutable `-id-<prefix>` hostname, or active custom domain.
pub(crate) async fn resolve_host(state: &AppState, host: &str) -> ApiResult<Option<ResolvedHost>> {
    let suffix = format!(".{}", state.settings.deploy_domain);
    if let Some(sub) = host.strip_suffix(&suffix) {
        if let Some((dep_id, project_id)) = sqlx::query_as::<_, (String, String)>(
            "SELECT a.deployment_id, d.project_id
             FROM alias a
             JOIN deployment d ON d.id = a.deployment_id
             JOIN project p ON p.id = d.project_id
             WHERE a.subdomain = $1 AND p.status != 'deleted'
             LIMIT 1",
        )
        .bind(sub)
        .fetch_optional(&state.db)
        .await?
        {
            let project: Option<Project> = sqlx::query_as("SELECT * FROM project WHERE id = $1")
                .bind(&project_id)
                .fetch_optional(&state.db)
                .await?;
            let deployment: Option<Deployment> =
                sqlx::query_as("SELECT * FROM deployment WHERE id = $1")
                    .bind(&dep_id)
                    .fetch_optional(&state.db)
                    .await?;
            if let Some(project) = project {
                let environment_id = deployment.as_ref().map(|d| d.environment_id.clone());
                return Ok(Some(ResolvedHost {
                    project,
                    deployment,
                    environment_id,
                    host_kind: "alias",
                }));
            }
        }

        // Immutable deployment hostname: `<project-slug>-id-<prefix>`
        if let Some((proj_slug, prefix)) = sub.rsplit_once("-id-") {
            if !proj_slug.is_empty()
                && prefix.len() >= 6
                && prefix.bytes().all(|b| b.is_ascii_hexdigit())
            {
                let pattern = format!("{prefix}%");
                let pair: Option<(String, String)> = sqlx::query_as(
                    "SELECT d.id, p.id
                     FROM deployment d
                     JOIN project p ON p.id = d.project_id
                     WHERE COALESCE(NULLIF(p.slug, ''), p.id) = $1
                       AND d.id LIKE $2
                       AND p.status != 'deleted'
                     ORDER BY d.created_at DESC
                     LIMIT 1",
                )
                .bind(proj_slug)
                .bind(&pattern)
                .fetch_optional(&state.db)
                .await?;
                if let Some((dep_id, project_id)) = pair {
                    let project: Option<Project> =
                        sqlx::query_as("SELECT * FROM project WHERE id = $1")
                            .bind(&project_id)
                            .fetch_optional(&state.db)
                            .await?;
                    let deployment: Option<Deployment> =
                        sqlx::query_as("SELECT * FROM deployment WHERE id = $1")
                            .bind(&dep_id)
                            .fetch_optional(&state.db)
                            .await?;
                    if let Some(project) = project {
                        let environment_id = deployment.as_ref().map(|d| d.environment_id.clone());
                        return Ok(Some(ResolvedHost {
                            project,
                            deployment,
                            environment_id,
                            host_kind: "immutable",
                        }));
                    }
                }
            }
        }
    }

    let dom: Option<(String, String)> = sqlx::query_as(
        "SELECT d.project_id, COALESCE(NULLIF(d.environment_id, ''), 'prod')
         FROM domain d
         JOIN project p ON p.id = d.project_id
         WHERE d.hostname = $1 AND d.status = 'active' AND d.type = 'route' AND p.status != 'deleted'
         LIMIT 1",
    )
    .bind(host)
    .fetch_optional(&state.db)
    .await?;
    if let Some((project_id, env_id)) = dom {
        let project: Option<Project> = sqlx::query_as("SELECT * FROM project WHERE id = $1")
            .bind(&project_id)
            .fetch_optional(&state.db)
            .await?;
        if let Some(project) = project {
            let deployment: Option<Deployment> = sqlx::query_as(
                "SELECT d.* FROM alias a
                 JOIN deployment d ON d.id = a.deployment_id
                 WHERE d.project_id = $1 AND a.type = 'environment_id' AND a.value = $2
                 ORDER BY d.created_at DESC
                 LIMIT 1",
            )
            .bind(&project.id)
            .bind(&env_id)
            .fetch_optional(&state.db)
            .await?;
            return Ok(Some(ResolvedHost {
                project,
                deployment,
                environment_id: Some(env_id),
                host_kind: "domain",
            }));
        }
    }
    Ok(None)
}

/// Resolve the project serving `host`: alias subdomain on the deploy
/// domain first, then an active custom domain.
pub(crate) async fn project_for_host(state: &AppState, host: &str) -> ApiResult<Option<Project>> {
    Ok(resolve_host(state, host).await?.map(|r| r.project))
}

pub(crate) async fn host_allowed_for_project(
    state: &AppState,
    project: &Project,
    host: &str,
) -> ApiResult<bool> {
    if host == project.hostname(&state.settings) {
        return Ok(true);
    }
    Ok(resolve_host(state, host)
        .await?
        .is_some_and(|r| r.project.id == project.id))
}

pub(crate) fn request_host(headers: &axum::http::HeaderMap) -> String {
    headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_lowercase()
}
