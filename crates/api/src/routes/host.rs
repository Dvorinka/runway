//! Host-header project resolution shared by same-origin platform endpoints.

use runway_core::models::Project;

use crate::error::ApiResult;
use crate::state::AppState;

/// Resolve the project serving `host`: alias subdomain on the deploy
/// domain first, then an active custom domain.
pub(crate) async fn project_for_host(state: &AppState, host: &str) -> ApiResult<Option<Project>> {
    let suffix = format!(".{}", state.settings.deploy_domain);
    if let Some(sub) = host.strip_suffix(&suffix) {
        let project: Option<Project> = sqlx::query_as(
            "SELECT p.* FROM alias a
             JOIN deployment d ON d.id = a.deployment_id
             JOIN project p ON p.id = d.project_id
             WHERE a.subdomain = $1 AND p.status != 'deleted' LIMIT 1",
        )
        .bind(sub)
        .fetch_optional(&state.db)
        .await?;
        if project.is_some() {
            return Ok(project);
        }
    }
    let project: Option<Project> = sqlx::query_as(
        "SELECT p.* FROM project p
         JOIN domain d ON d.project_id = p.id
         WHERE d.hostname = $1 AND d.status = 'active' AND p.status != 'deleted'
         LIMIT 1",
    )
    .bind(host)
    .fetch_optional(&state.db)
    .await?;
    Ok(project)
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
