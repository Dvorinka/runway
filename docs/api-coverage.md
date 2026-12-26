# Runway API coverage

Generated from `crates/api/src/api_surface.json` by `crates/api/src/api_surface.rs`. Do not edit by hand. Regenerate with:

```bash
UPDATE_API_DOCS=1 cargo test -p runway-api api_surface
```

- HTTP operations discovered in `crates/api/src/lib.rs`: 208
- Operations with a CLI command: 134 (100.0% of 134 non-excluded)
- Operations with an MCP tool: 92 (68.7% of 134 non-excluded)
- Deliberate design exclusions: 74
- Decision coverage: 208/208 (100.0%)

The CI test `api_surface_matches_router` fails if a new route in `crates/api/src/lib.rs` is missing from this table. `api_surface_docs_are_fresh` fails if `docs/openapi.json` or this file drifts.

MCP intentionally leaves credential, instance-admin and inbound webhook operations on the CLI or REST surfaces; every agent workflow has a task-shaped tool.

| Method | Path | CLI command | MCP tool | Decision |
| --- | --- | --- | --- | --- |
| GET | `/health` | `runway doctor` | - | covered: CLI (human/credential surface) |
| GET | `/llms.txt` | - | - | excluded: agent documentation endpoint (generated llms.txt) |
| GET | `/llms-full.txt` | - | - | excluded: agent documentation endpoint (concatenated docs) |
| GET | `/docs.json` | - | - | excluded: agent documentation endpoint (doc index) |
| POST | `/api/auth/login` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/register` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/logout` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/providers` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/email/login` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/email/resend` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/email/verify` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/me` | `runway whoami` | - | covered: CLI (human/credential surface) |
| PATCH | `/api/auth/me` | - | - | excluded: auth/session plumbing |
| DELETE | `/api/auth/me` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/password` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/totp/enroll` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/totp/verify` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/totp/challenge` | - | - | excluded: auth/session plumbing |
| POST | `/api/auth/totp/disable` | - | - | excluded: auth/session plumbing |
| PUT | `/api/auth/avatar` | - | - | excluded: auth/session plumbing |
| DELETE | `/api/auth/avatar` | - | - | excluded: auth/session plumbing |
| GET | `/api/avatars/{kind}/{id}` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/oauth/{provider}` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/oauth/{provider}/callback` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/oidc` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/oidc/callback` | - | - | excluded: auth/session plumbing |
| GET | `/api/auth/oidc/info` | - | - | excluded: auth/session plumbing |
| GET | `/api/v1/admin/allowlist` | `runway admin allowlist list` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/allowlist` | `runway admin allowlist add` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/admin/allowlist/{id}` | `runway admin allowlist remove --yes` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/admin/jobs` | `runway admin jobs list` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/admin/jobs` | `runway admin jobs prune --yes` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/jobs/{id}/retry` | `runway admin jobs retry` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/admin/system` | `runway admin system` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/admin/dependencies` | `runway deps` | `get_platform_status` | covered: CLI and MCP |
| GET | `/api/v1/admin/nodes` | `runway admin nodes list` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/nodes` | `runway admin nodes add` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/admin/nodes/{id}` | `runway admin nodes remove --yes` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/nodes/{id}/health` | `runway admin nodes health` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/nodes/{id}/approve` | `runway nodes approve` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/nodes/{id}/tls` | `runway admin nodes tls set` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/admin/nodes/{id}/tls` | `runway admin nodes tls clear --yes` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/admin/nodes/tokens` | `runway nodes token ls` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/admin/nodes/tokens` | `runway admin nodes tokens create` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/admin/nodes/tokens/{id}` | `runway nodes token rm --yes` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/nodes/checkin` | - | - | excluded: runner/agent node enrollment protocol |
| GET | `/install-node.sh` | - | - | excluded: runner/agent node enrollment protocol |
| POST | `/api/github/webhook` | - | - | excluded: webhook receiver (inbound provider event) |
| POST | `/api/deploy-hook/{token}` | - | - | excluded: webhook receiver (public deploy hook trigger) |
| GET | `/api/v1/github/app/status` | `runway git github-app status` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/github/app/register` | `runway git github-app register` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/github/app/callback` | - | - | excluded: browser OAuth manifest callback |
| POST | `/api/gitea/webhook` | - | - | excluded: webhook receiver (inbound provider event) |
| POST | `/api/forgejo/webhook` | - | - | excluded: webhook receiver (inbound provider event) |
| POST | `/api/gitlab/webhook` | - | - | excluded: webhook receiver (inbound provider event) |
| POST | `/api/bitbucket/webhook` | - | - | excluded: webhook receiver (inbound provider event) |
| POST | `/api/v1/git/{provider}/connect` | `runway git connect` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/git/{provider}/connections` | `runway git connections` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/git/{provider}/connections/{conn_id}` | `runway git disconnect --yes` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/git/{provider}/connections/{conn_id}/repos` | `runway git repos` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/git/{provider}/connections/{conn_id}/branches/{*full}` | `runway git branches` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/github/installations` | `runway git installations` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/github/installations/{id}/repos` | `runway git installation-repos` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/projects` | `runway project list` | `search_projects` | covered: CLI and MCP |
| POST | `/api/v1/projects` | `runway project create` | `create_project` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}` | `runway project show` | `get_project` | covered: CLI and MCP |
| PATCH | `/api/v1/projects/{id}` | `runway project update` | `update_project` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}` | `runway project delete --yes` | `delete_project` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/site-toolbar` | - | - | excluded: edge toolbar runtime |
| GET | `/api/v1/site-toolbar/handshake` | - | - | excluded: edge toolbar runtime |
| GET | `/api/v1/projects/{id}/site-toolbar/authorize` | - | - | excluded: edge toolbar runtime |
| GET | `/api/v1/projects/{id}/site-toolbar/launch` | - | - | excluded: edge toolbar runtime |
| GET | `/runway-toolbar-handshake.js` | - | - | excluded: edge toolbar runtime |
| GET | `/api/v1/projects/{id}/protection/bypass-secret` | `runway project bypass-secret` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/projects/{id}/protection/bypass-secret/rotate` | `runway project rotate-bypass-secret --yes` | - | covered: CLI (human/credential surface) |
| PUT | `/api/v1/projects/{id}/avatar` | - | - | excluded: dashboard avatar upload |
| DELETE | `/api/v1/projects/{id}/avatar` | - | - | excluded: dashboard avatar upload |
| GET | `/api/v1/projects/{id}/env` | `runway env list` | `get_env` | covered: CLI and MCP |
| PUT | `/api/v1/projects/{id}/env` | `runway env push --yes` | `manage_env` | covered: CLI and MCP |
| PATCH | `/api/v1/projects/{id}/env` | `runway env set --yes` | `manage_env` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/usage` | `runway usage` | `get_project_insights` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/deploy-tokens` | `runway project deploy-token create` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/projects/{id}/deploy-tokens/{token_id}` | `runway project deploy-token delete --yes` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/projects/{id}/domains` | `runway domains list` | `manage_domain` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/domains` | `runway domains add` | `manage_domain` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/domains/{domain_id}/verify` | `runway domains verify` | `manage_domain` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/domains/{domain_id}/assign-cloudflare` | `runway domains assign-cf` | `manage_domain` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}/domains/{domain_id}` | `runway domains remove --yes` | `manage_domain` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/deployments` | `runway deployment list` | `search_deployments` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/deployments` | `runway deployment create` | `deploy_project` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/environments/{env_id}/rollback` | `runway rollback --yes` | `rollback_environment` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/webhooks` | `runway webhook list` | `manage_webhook` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/webhooks` | `runway webhook create` | `manage_webhook` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/cron` | `runway cron list` | `manage_cron` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/cron` | `runway cron add` | `manage_cron` | covered: CLI and MCP |
| PATCH | `/api/v1/projects/{id}/cron/{job_id}` | `runway cron enable` | `manage_cron` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}/cron/{job_id}` | `runway cron rm --yes` | `manage_cron` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/redirects` | `runway redirect list` | `manage_redirect` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/redirects` | `runway redirect create` | `manage_redirect` | covered: CLI and MCP |
| PATCH | `/api/v1/projects/{id}/redirects/{rid}` | `runway redirect update` | `manage_redirect` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}/redirects/{rid}` | `runway redirect delete --yes` | `manage_redirect` | covered: CLI and MCP |
| GET | `/api/v1/status/{slug}` | - | - | excluded: public status page (browser surface) |
| GET | `/api/v1/status/{slug}/badge` | - | - | excluded: public status badge (browser surface) |
| POST | `/_runway-rum` | - | - | excluded: browser analytics/rum ingest beacon |
| GET | `/_runway/toolbar/loader.js` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/toolbar/toolbar.css` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/toolbar/state` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/toolbar/logs` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/_runway/toolbar/exchange` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/toolbar/login` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/toolbar/callback` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/_runway/toolbar/redeploy` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/_runway/toolbar/rollback` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/_runway/toolbar/reconcile` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/_runway/toolbar/logout` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/config` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/kv` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/kv/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| PUT | `/_runway/kv/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| DELETE | `/_runway/kv/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| PUT | `/_runway/blob` | - | - | excluded: service-plane runtime route (deployment origin) |
| GET | `/_runway/blob/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| PUT | `/_runway/blob/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| DELETE | `/_runway/blob/{*key}` | - | - | excluded: service-plane runtime route (deployment origin) |
| POST | `/api/v1/rum` | - | - | excluded: browser analytics/rum ingest beacon |
| GET | `/api/v1/projects/{id}/logs` | `runway logs --project` | `get_project_insights` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/speed` | `runway project speed` | `get_project_insights` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/analytics` | `runway project analytics` | `get_project_insights` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/export` | `runway env pull` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/projects/{id}/import` | `runway project import` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/projects/{id}/webhooks/{webhook_id}` | `runway webhook delete --yes` | `manage_webhook` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/services` | `runway service ls` | `manage_services` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/services/{kind}` | `runway service enable` | `manage_services` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}/services/{kind}` | `runway service disable --yes` | `manage_services` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/services/{kind}/rotate` | `runway service rotate` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/projects/{id}/services/blob/objects` | `runway service objects list` | `manage_services` | covered: CLI and MCP |
| DELETE | `/api/v1/projects/{id}/services/blob/objects/{object_id}` | `runway service objects rm --yes` | `manage_services` | covered: CLI and MCP |
| GET | `/api/v1/projects/{id}/services/kv/entries` | `runway service kv list` | `manage_services` | covered: CLI and MCP |
| GET | `/api/v1/teams` | `runway team list` | `search_teams` | covered: CLI and MCP |
| POST | `/api/v1/teams` | `runway team create` | `manage_team` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}` | `runway team show` | `get_team` | covered: CLI and MCP |
| PATCH | `/api/v1/teams/{id}` | `runway team update` | `manage_team` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}` | `runway team delete --yes` | `manage_team` | covered: CLI and MCP |
| PUT | `/api/v1/teams/{id}/avatar` | - | - | excluded: dashboard avatar upload |
| DELETE | `/api/v1/teams/{id}/avatar` | - | - | excluded: dashboard avatar upload |
| GET | `/api/v1/teams/{id}/usage` | `runway team usage` | `get_team` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/kern` | `runway team kern get` | `manage_team` | covered: CLI and MCP |
| PUT | `/api/v1/teams/{id}/kern` | `runway team kern set` | `manage_team` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/kern` | `runway team kern delete --yes` | `manage_team` | covered: CLI and MCP |
| PATCH | `/api/v1/teams/{id}/members/{user_id}` | `runway team member role` | `manage_team` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/members/{user_id}` | `runway team member remove --yes` | `manage_team` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/invites` | `runway team invite list` | `manage_team` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/invites` | `runway team invite create` | `manage_team` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/invites/{invite_id}` | `runway team invite revoke --yes` | `manage_team` | covered: CLI and MCP |
| GET | `/api/v1/invites/{id}` | `runway team invite show` | `manage_team` | covered: CLI and MCP |
| POST | `/api/v1/invites/{id}/accept` | `runway team invite accept` | `manage_team` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/audit` | `runway audit --team` | `search_audit` | covered: CLI and MCP |
| GET | `/api/v1/audit` | `runway audit` | `search_audit` | covered: CLI and MCP |
| GET | `/api/v1/audit/export` | `runway audit --export` | `search_audit` | covered: CLI and MCP |
| GET | `/api/v1/notifications` | `runway notification list` | `manage_notifications` | covered: CLI and MCP |
| POST | `/api/v1/notifications/mark-read` | `runway notification read` | `manage_notifications` | covered: CLI and MCP |
| GET | `/api/deploy` | - | - | excluded: public deploy button prefill (browser surface) |
| GET | `/api/v1/projects/{id}/hooks` | `runway hook list` | `manage_hook` | covered: CLI and MCP |
| POST | `/api/v1/projects/{id}/hooks` | `runway hook create` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/projects/{id}/hooks/{hook_id}` | `runway hook delete --yes` | `manage_hook` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/storage` | `runway storage list` | `manage_storage` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/storage` | `runway storage create` | `manage_storage` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/storage/{storage_id}` | `runway storage show` | `manage_storage` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/storage/{storage_id}` | `runway storage delete --yes` | `manage_storage` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/storage/{storage_id}/reset` | `runway storage reset --yes` | `manage_storage` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/storage/{storage_id}/link` | `runway storage link` | `manage_storage` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/storage/{storage_id}/link/{project_id}` | `runway storage unlink --yes` | `manage_storage` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/webhooks` | `runway webhook list --team` | `manage_webhook` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/webhooks` | `runway webhook create --team` | `manage_webhook` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/webhooks/{webhook_id}` | `runway webhook delete --team --yes` | `manage_webhook` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/cloudflare` | `runway team cloudflare status` | `manage_team` | covered: CLI and MCP |
| DELETE | `/api/v1/teams/{id}/cloudflare` | `runway team cloudflare disconnect --yes` | `manage_team` | covered: CLI and MCP |
| POST | `/api/v1/teams/{id}/cloudflare/connect` | `runway team cloudflare connect` | `manage_team` | covered: CLI and MCP |
| GET | `/api/v1/teams/{id}/cloudflare/zones` | `runway team cloudflare zones` | `manage_team` | covered: CLI and MCP |
| POST | `/api/mcp` | `runway mcp serve` | `all tools (Streamable HTTP transport)` | covered: CLI and MCP |
| DELETE | `/api/mcp` | - | - | excluded: MCP session teardown (transport plumbing) |
| GET | `/api/v1/openapi.json` | - | - | excluded: contract endpoint (snapshot checked in docs/openapi.json) |
| GET | `/api/v1/projects/{id}/events` | - | - | excluded: browser live stream (SSE project events) |
| GET | `/api/v1/events/tower` | - | - | excluded: browser live stream (SSE tower wake channel) |
| POST | `/api/v1/projects/{id}/deployments/upload` | `runway deploy` | `deploy_project` | covered: CLI and MCP |
| GET | `/api/v1/deployments` | `runway deployment list` | `search_deployments` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}` | `runway deployment show` | `get_deployment` | covered: CLI and MCP |
| PATCH | `/api/v1/deployments/{id}` | `runway deployment update` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/deployments/{id}/manifest` | `runway deployment manifest` | `get_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/preview` | `runway deployment preview` | `get_deployment` | covered: CLI and MCP |
| POST | `/api/v1/deployments/{id}/cancel` | `runway deployment cancel --yes` | `cancel_deployment` | covered: CLI and MCP |
| POST | `/api/v1/deployments/{id}/skip` | `runway deployment skip --yes` | `skip_deployment` | covered: CLI and MCP |
| POST | `/api/v1/deployments/{id}/redeploy` | `runway deployment redeploy --yes` | `redeploy_deployment` | covered: CLI and MCP |
| POST | `/api/v1/deployments/{id}/promote` | `runway deployment promote --yes` | `promote_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/diff` | `runway deployment diff` | `promote_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/logs` | `runway deployment logs` | `get_deployment_logs` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/logs/stream` | - | - | excluded: browser live stream (SSE deployment logs) |
| GET | `/api/v1/deployments/{id}/stats` | `runway deployment stats` | `get_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/metrics` | `runway deployment metrics` | `get_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/og` | `runway deployment og` | `get_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/files` | `runway deployment files` | `get_deployment` | covered: CLI and MCP |
| GET | `/api/v1/deployments/{id}/source` | `runway deployment source` | `get_deployment` | covered: CLI and MCP |
| POST | `/api/v1/deployments/{id}/reconcile` | `runway deployment reconcile --yes` | - | covered: CLI (human/credential surface) |
| GET | `/api/v1/keys` | `runway key list` | - | covered: CLI (human/credential surface) |
| POST | `/api/v1/keys` | `runway key create` | - | covered: CLI (human/credential surface) |
| DELETE | `/api/v1/keys/{id}` | `runway key revoke --yes` | - | covered: CLI (human/credential surface) |
| POST | `/api/deploy` | `runway deployment trigger` | - | covered: CLI (human/credential surface) |
| ANY | `/api/{*rest}` | - | - | excluded: API 404 fallback (SPA catch-all) |
