# Agents: CLI, API keys, MCP

Everything the dashboard does is reachable headless — one REST API,
three front doors.

## Machine-readable docs

`GET /llms.txt`, `GET /llms-full.txt` (every doc concatenated), and
`GET /docs.json` (page index + heading anchors). OpenAPI:
`GET /api/v1/openapi.json`.

## CLI

```bash
runway login                      # browser or API-key auth
runway link [--force]             # link cwd → project (.runway/project.json + .runway/AGENTS.md)
runway deploy --follow            # upload source, stream build logs
runway deploy --root ../..        # monorepo: pack the repo root; project
                                  # config.root_directory picks the app subtree
runway inspect <deployment-id> --json  # status, preview URL, current and previous targets
runway inspect <deployment-id> --usage # metadata-only manifest + build/artifact/log usage counters
runway open <deployment-id> --print    # print that deployment's preview URL
runway logs --follow              # runtime logs (deployment)
runway logs --project             # merged tail across recent deployments
runway stats                      # live CPU/mem/net snapshot
runway usage [--days 30]          # deploy counts, build time, artifact/image/bandwidth bytes
runway env set KEY=value          # env vars
runway env pull                   # .env.local from project (decrypted)
runway env diff prod staging      # key-presence diff between environments
runway domains add app.example.com
runway domains assign-cf app.example.com
runway promote --diff             # env/config key changes a promotion would make
runway rollback                   # instant alias re-point to previous deploy
runway open                       # current deployment URL
runway nodes ls                   # remote Docker nodes + status
runway nodes add --command        # print the one-line enroll command
runway nodes approve <id|name>    # admit a waiting node
runway audit                      # actions this account is allowed to see
runway audit --action deployment.create
runway audit --before 120 --at 2026-11-12T14:16:25Z   # older rows, from that row
runway audit --export > audit.csv # every visible row, CSV (or --json)
runway cron add nightly --schedule "every 6 hours" --branch main
runway cron add ping --schedule "every 5 minutes" --kind http --path /api/cron --method POST
runway cron                           # list scheduled jobs
runway cron disable nightly           # pause a job (enable to resume)
runway cron rm nightly --yes          # delete a job
runway service                        # list managed KV/Blob services + usage
runway service enable kv|blob         # enable primitive for linked project
runway service disable kv|blob        # disable (retains data; --purge deletes)
runway service rotate kv|blob [--json]# rotate rk_/rkp_ token pair
runway service blob ls|rm             # inspect or delete blob objects
runway service kv ls                  # inspect KV entries
runway source pull <id> [--out f]     # download the retained upload source tarball
runway deps [--json]                  # live dependency/self-sufficiency report (superadmin)
runway doctor --deps [--json]         # preflight plus dependency probes
```

`--json` on the read commands (`projects`, `deployments`, `env`,
`domains`, `cron`, `nodes`, `whoami`, `status`, `stats`, `inspect`, `audit`) prints the raw API
payload for scripts. Destructive commands (`nodes rm`,
`domains remove`, `cron rm`, `service disable --purge`, `service objects rm`)
ask for typed confirmation on a TTY and require `--yes` when piped. When a
delete hits the `409 requires_confirmation` gate the CLI prints the affected
dependents, then asks again (or requires `--yes` non-interactively) before
retrying with `?confirm=true`. `runway link` also writes
`.runway/AGENTS.md` (skipped when present unless `--force`).

Auth config: `~/.config/runway`. Install via release tarball, the npm
wrapper (`npm i -g @tdvorakdev/runway`), or Homebrew
(`homebrew/runway.rb`).

## API keys

Settings → API keys mint `ak_` tokens (optional `project_id` and
`scopes`: `read`, `deploy`, `env`, `manage`; empty = full access). Use
as `Authorization: Bearer ak_…` against `/api/v1/*`. Deploy tokens
(`dp_`) authenticate push-to-deploy CI without full account access.
Restricted `ak_` keys fail closed on unlisted routes and cannot mint
keys or call `/api/mcp`.

## MCP

`POST /api/mcp` speaks JSON-RPC 2.0 (`initialize` / `tools/list` /
`tools/call`). Tool surface:

Also: `runway doctor [--json] [--deps]` (API/auth/link preflight, with
optional live dependency probes) and `runway deploy --dry-run` (resolved
plan JSON, nothing deployed).

## api/ functions

A static project that ships an `api/` directory gets serverless
handlers on the same domain: each `api/*.{js,ts,mjs,cjs}` file is
bundled with esbuild and served by a shared `node:http` dispatcher.
Both Vercel contracts work: `(req,res)` handlers get
`res.status/json/send/redirect`, `req.query`, parsed JSON body; and
single-arg handlers get a Web `Request` and can return a `Response`
(Vercel `runtime: 'edge'` style — `export const config` is ignored,
everything runs on Node ≥18 globals). `[id]`/`[...rest]` dynamic
segments, `api/index.*` → `/api`. Static assets keep serving under `/`. One
process, no per-function isolation — project npm deps resolve from the
repo's `package.json` and are bundled inline.

## Deploy hooks

`POST /api/deploy-hook/{token}` triggers a deployment with no auth —
the 128-bit `dh_` token is the credential (Vercel Deploy Hooks parity).
Manage via `POST/GET/DELETE /api/v1/projects/{id}/hooks` or the MCP
tools; the token is returned once at creation.

## PR preview policy

`deployment_rules` gains, beyond `preview_prs`/`auto_deploy`:
`preview_drafts` (default true), `preview_forks` (default false —
untrusted code, opt in explicitly), `preview_label` (PR must carry the
label), `cancel_superseded` (default true — pending builds on the same
ref cancel when a newer push arrives), `preview_comment`
(`off`/`minimal`/`full` — full updates the comment with ready/failed +
duration).

Fork-PR deployments run untrusted code: `preview_forks` is opt-in, and
when enabled the build and runtime containers receive only `RUNWAY_*`
system vars — project env vars are withheld (Vercel parity).

`list_projects`, `get_project`, `list_deployments`, `get_deployment`,
`get_deployment_manifest`, `get_deployment_source`,
`get_deployment_logs`, `deployment_stats`, `get_project_usage`, `get_team_usage`, `deploy_project`,
`cancel_deployment`, `skip_deployment`, `redeploy_deployment`,
`promote_deployment`, `promotion_diff`, `rollback_environment`, `list_env`, `set_env`,
`list_domains`, `list_audit`, `export_audit`,
`list_cron_jobs`, `create_cron_job`, `set_cron_job`, `delete_cron_job`,
`update_project_config`, `create_deploy_hook`, `delete_deploy_hook`,
`add_domain`, `verify_domain`, `delete_domain`, `list_storage`,
`create_storage`, `link_storage`, `list_services`,
`rotate_service_token`, `list_blob_objects`, `delete_blob_object`,
`kv_entries`, `get_platform_dependencies` (41 tools total).
`get_platform_dependencies` is superadmin-only and returns the same live
Postgres/Docker/Traefik and runner-override report as
`GET /api/v1/admin/dependencies`.
`deploy_project` accepts `idempotency_key`; REST deploy endpoints take
an `Idempotency-Key` header (same key → `idempotent_replay: true`).
`get_deployment`, `GET /api/v1/deployments/{id}`, and `runway inspect --json`
return the same deployment details. Use `preview_url` for opening a serving
deployment and `prod_state.current_deployment_id` for the production alias target.
The protocol-level `ping` method answers `{}` — it is
not a callable tool.

Write tools (`deploy_project`, `set_env`, `rollback_environment`, …)
respect the same RBAC gates as the REST surface — issue the key to an
account with the minimum role the automation needs.

## KERN build executor (optional)

`project.config.build_executor = "kern"` sends builds to a
self-hosted KERN fleet instead of the local Docker runner. Credentials
resolve per team first (`GET/PUT/DELETE /api/v1/teams/{id}/kern`,
`token` encrypted at rest and never returned), falling back to the
instance envs `RUNWAY_KERN_URL`, `RUNWAY_KERN_TOKEN`,
`RUNWAY_KERN_PROJECT` (the KERN project slug dispatches go through).
`config.kern_labels` (array) selects runners — default
`["self-hosted","linux","docker"]`, i.e. docker-executor runners, since
`container.image` is used.

- **Static mode** (`output_directory`): source travels as a
  content-addressed bundle, the `runway-out` artifact returns via
  `actions/upload-artifact`, and the usual SWS serve path takes over.
- **Server mode**: the source/install/build steps run on KERN (start
  command excluded), the built workspace returns as an `app.tgz` inside
  the artifact, extracts into `data/kernapp/<deployment_id>`, and is
  bind-mounted at `/app` for a local serve container that runs only the
  start command.
- **Dockerfile mode** (`dockerfile_path`) stays local — no remote image
  builder handoff is implemented.

## Edge metadata headers

Every deployment router injects and overwrites these request headers
(client-supplied values never pass through):
`X-Runway-Deployment-Id`, `X-Runway-Project-Id`,
`X-Runway-Environment`, `X-Runway-Commit-Sha`,
`X-Runway-Deployment-Url`, `X-Runway-Instance` (the instance
`APP_HOSTNAME`). Service routers (`/_runway*`) and redirect routers do
not carry them.

## Manifest and public inspect

`GET /api/v1/deployments/{id}/manifest` returns metadata (`id`,
`project_id`, `environment_id`, `branch`, `commit_sha`, `preset`,
`runtime`, `status`, `computed_status`, `conclusion`, `aliases`,
`env_keys` — key names only, never values) plus `usage`
(`build_seconds`, `artifact_bytes`, `log_bytes`). It requires read RBAC
unless `PATCH /api/v1/deployments/{id} {"public_inspect": true}` has
opted the deployment in (writer RBAC).

## Destructive confirmation

Cascading deletes return `409` with
`{error, code: "requires_confirmation", affected: [{kind, id, label}]}`
unless `?confirm=true` is passed: project delete with active
deployments, domain delete with a live alias route, storage delete with
linked active projects. Project delete also keeps the typed-name body
confirm (`{"confirm": "<project name>"}`) on the non-query path.

## Opt-in instance quotas

Set `INSTANCE_MAX_DEPLOYS_PER_DAY_PER_TEAM`,
`INSTANCE_MAX_CONCURRENT_BUILDS`, or `INSTANCE_BANDWIDTH_CAP_BYTES` to
enforce admin policy. A rejection is `429` with `Retry-After` and
`{error, code: "quota_exceeded", bucket, current, limit, resetAt,
retryAfterSeconds, suggestion}`. Unset means unlimited. Full defaults:
`docs/limits.md`.

## Webhooks

Per-project `config.webhook_url` receives deploy lifecycle events
(`deployment.succeeded`, `deployment.failed`, `deployment.crashed`).
Project → Settings → Webhooks manages additional endpoints.

## Provider webhooks

GitHub (app manifest or manual), GitLab, Gitea, and Bitbucket push to
`/api/{provider}/webhook`. Bitbucket payloads are verified by resolving
the real branch head through the connection API — the payload sha is
never trusted.

GitHub App credentials resolve two ways: the one-click manifest flow
(`GET /api/v1/github/app/register` → `app/callback`, stored encrypted
in `github_app`) or env vars — `GITHUB_APP_ID`, `GITHUB_APP_NAME`,
`GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`. Env wins when
set; `GET /api/v1/github/app/status` reports which source is active.
The private key accepts `\n`-escaped newlines for dotenv/compose use.
Bitbucket connections accept a `base_url` for Server/self-hosted
topologies.
