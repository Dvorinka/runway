# Architecture

Runway is a single-binary deployment platform. One `runway` executable runs
the API, the deployment workers, and serves as the end-user CLI. Postgres is
the only datastore — it doubles as the job queue.

Informed by the devpush reference implementation (`~/Desktop/PROG+HTML/devpush`),
whose schema, deployment lifecycle, and edge cases are the spec for this rewrite.

## Process model

```
runway serve
├── axum API          — REST, webhooks, SSE, MCP, hosts the React SPA
├── deploy worker     — claims queued deployments (SKIP LOCKED)
├── monitor loop      — probes containers, reconciles observed state
├── cron tick         — scheduled jobs
└── (sidecars)        — traefik, cloudflared, pgsql run as containers
```

No Redis. Jobs are Postgres rows claimed with
`SELECT ... FOR UPDATE SKIP LOCKED`; multi-node scaling can add a real
broker later without changing semantics.

## Crates

- **runway-core** — Settings (env), sqlx pool + migrations, bollard Docker
  client, Traefik dynamic-config writer, Cloudflare client, domain models,
  framework detection, log tailing.
- **runway-api** — axum router. REST under `/api/v1`, deploy tokens under
  `/api/deploy`, git webhooks, SSE streams, MCP endpoint (`/api/mcp`),
  and the compiled React SPA as fallback.
- **runway-worker** — the deployment pipeline and background loops.
- **runway** (cli) — `serve`, `migrate`, `login`, `link`, `deploy`, `logs`,
  `env`, `domains`, `open`. Remote commands are thin calls to the REST API.

## Deployment flow (Phase 1 spec, ported from devpush)

1. **Trigger** — GitHub webhook / manual / API / CLI upload → `deployment`
   row (`status=prepare`) enqueued in Postgres.
2. **Claim** — deploy worker locks the row, snapshots project config
   (runner image, commands, env vars, port, root directory).
3. **Build & run** - a `runway-dep-<id>` deployment container is created
   on a per-deployment edge network (`runway_edge_<id>`) + per-team
   workspace network (`runway_ws_<team>`); inside: clone at commit ->
   `runway.json`/`devpush.json`-style config overrides -> build ->
   pre-deploy -> start on `$PORT`. Throwaway `runway-build-<id>` /
   `runway-fetch-<id>` helpers carry build/fetch roles and are removed
   when done. Pre-rename `runner-<id>` containers remain readable via
   `runway.deployment_id`.
4. **Probe** — monitor polls the configured port until ready or timeout.
5. **Finalize** — mark `completed/succeeded`, swap aliases (branch,
   environment, environment_id), regenerate Traefik file config
   (atomically), fire webhooks, clean up superseded containers.
6. **Fail** — stop/remove container, mark `failed`, emit events.

Statuses: `prepare → deploy → finalize → completed` with conclusion
`succeeded | failed | canceled | skipped`.

## Networking

- `runway_default` — Traefik, app, public-facing services.
- `runway_internal` — Postgres, Docker socket proxy (internal-only).
- `runway_edge_<deployment-id>` - Traefik to deployment container, per deployment.
- `runway_ws_<team-id>` — east/west between a team's deployments.
- `runway_build_<deployment-id>` - egress-only bridge for build/fetch helpers.
- No shared deployment network; lateral movement is denied by topology.

## Domains & TLS

- Aliases: immutable `…-id-<sha7>`, branch `…-branch-<name>`,
  environment `…-env-<slug>` hostnames under `DEPLOY_DOMAIN`.
- Custom domains: `Domain` rows → Traefik file-provider routers
  (`Host()` rules, redirect types 301/302/307/308).
- TLS: ACME via Traefik (HTTP-01 or DNS-01 provider matrix), or
  `DISABLE_TLS` when an upstream edge terminates TLS.

## Access paths (the CGNAT story)

Two ingress modes, orthogonal to each other:

1. **Direct IP** — standard: A record → server, ACME certs, ports 80/443.
2. **Cloudflare Tunnel** — `cloudflared` sidecar(s) make outbound
   connections; Cloudflare edge terminates TLS and forwards to Traefik.

Tunnel scope levels:

- **Instance tunnel** (admin, new in Runway): one tunnel covering
  `APP_HOSTNAME` + `*.DEPLOY_DOMAIN`. Set up during install or from admin
  settings — makes a home server fully usable with no public IP.
- **Team tunnel** (from devpush): per-team tunnel for custom domains;
  domains get CNAME → `<tunnel-id>.cfargotunnel.com`, ingress updated on
  every assign/remove.

The platform manages cloudflared container lifecycle, tunnel credentials
(encrypted at rest), DNS records, and ingress rules — one-click per domain.

## Logs

File-tailed, not Loki:

- Deployment containers log to Docker's json-file driver (bounded:
  10 MiB x 5 per container).
- The worker streams `docker logs --follow` for live SSE and appends to
  `data/logs/<deployment_id>.log` for history.
- Log queries = file reads; no extra containers, no retention daemon.

Trade-off: no LokiQL. Acceptable at this product's scale; a Loki backend
can be reintroduced behind a `LogStore` trait if ever needed.

## Static deployments and `api/` functions (the frontend wedge)

Three deployment modes share one pipeline:

- **Service** — long-lived container behind Traefik (SSR/backend).
- **Static** - build in the `runway-build-*` helper (using the selected
  runner image), extract `output_directory` (e.g. `dist/`), serve via
  `static-web-server` in `runway-dep-*`.
- **Static + `api/` functions shim** — static projects shipping
  `api/*.{js,ts,mjs,cjs}` bundle handlers via esbuild into a shared
  `node:http` dispatcher supporting `(req, res)` and Web
  `Request`/`Response` contracts alongside static output on one domain.

## Same-origin platform routes (`/_runway*`)

Traefik routes reserved prefixes on project hosts directly to `runway@docker`
with priorities above `router-assets-*` `PathRegexp` rules:

- `/_runway/toolbar/*` (priority 250) — Shadow DOM site toolbar,
  cross-domain JWT cookie handoff, live stats, logs, redeploy/rollback/reconcile.
- `/_runway/*` (priority 240) — managed service plane (KV + Blob,
  `rk_`/`rkp_` tokens; see `docs/service-plane.md`).
- `/_runway-rum` (priority 240) — speed insights and web analytics beacons.
- `?_runway_preview=<token>` (priority 200) — strips `X-Frame-Options`
  and sets `frame-ancestors` to the dashboard origin for live previews.

## API surface (Phase 4 spec)

- `ak_` API keys → full REST (`/api/v1/*`), OpenAPI via utoipa/aide.
- `dp_` deploy tokens → `POST /api/deploy` (env-scoped).
- CLI: tarball upload deploy (`POST /api/v1/deployments` with a source
  archive — bypasses git clone), plus login/link/logs/env/domains.
- MCP: real protocol — JSON-RPC 2.0 `initialize`, `tools/list`,
  `tools/call` on streamable HTTP at `/api/mcp`, `ak_` auth.

## Data model (migrations `0001..0029`, next `0030`)

user, user_identity, team, team_member, team_invite, project, deployment,
alias, domain, redirect_rule, github_installation, gitea/gitlab/bitbucket
_connection, cloudflare_connection, storage, storage_project, service_token,
kv_entry, blob_object, deploy_token, api_key (optional `project_id` +
`scopes`), webhook (team/project), deploy_hook, notification, audit_log,
cron_job (`deploy` | `http`), email_token, rum_event, analytics_event,
deployment_metric, project_permission, queue_worker, remote_node,
node_enrollment_token.

## Explicit non-goals

- Per-function isolation, ISR, edge-runtime middleware — out of scope
  by design; Next.js standalone output and the shared `api/` shim cover
  realistic workloads (isolation ADR tracked in `docs/agents/playbook.md`).
- Self-built CDN — Cloudflare proxied mode is the CDN.
- Kubernetes — remote Docker nodes (with a real return path) cover scale-out.
