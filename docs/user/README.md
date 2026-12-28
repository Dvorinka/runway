# User docs — shipped behavior

What Runway does from the user's seat. Describes what shipped, not what
is planned; update in the same PR as the behavior change.

- **Sign-in** — email + password; first registered user becomes instance
  admin. No mail server or OAuth app required.
- **Projects** — create from a repo or preset; each project gets a
  `*.DEPLOY_DOMAIN` alias and one production alias.
- **Deploys** — `runway link` in a repo, then `runway deploy --yes --follow`;
  lifecycle `prepare → deploy → finalize → completed`. Rollback re-points
  the alias instantly (`runway rollback`). `runway promote <id> --diff`
  lists env and config keys that would change before the alias moves;
  values stay on the server. Custom domains and redirect rules are
  project-scoped and are not part of that change.
- **Env vars** — `runway env set/pull`; stored encrypted, decrypted only
  at deploy/runtime and for `env pull`.
- **Domains** — custom domains verify then route; `assign-cf` binds one
  to a team Cloudflare tunnel for hosts without a public IP.
- **Logs & stats** — per-deployment build/runtime logs, `--project`
  merged tail, live CPU/mem/net snapshot. Deployment containers are
  named `runway-dep-*` and labelled `com.runway.role=deployment`; the API
  and Deployment details expose the container name.
- **Teams** — membership boundary for projects, tunnels, API keys.
- **Activity** — audit log at `/activity` and `runway audit`. The instance
  admin sees every team. A team admin sees that team. A member sees only
  their own actions. Secret values are not in the log. Download CSV
  exports the rows on screen. Earlier loads the next older page.
  A deployment action opens that deployment. `runway audit --before ID --at TIME`
  continues from that row, using its id and its time together. `?` lists keyboard shortcuts; `g` then `a`
  opens Activity.
- **Health checks** — HTTP probes write `unhealthy` observed status,
  notify, and auto-requeue — evidence, not guesses.
- **Notifications** — deploy lifecycle and crash alerts; unread badge in
  the header.
- **Analytics** — first-party privacy-preserving web analytics (daily
  HMAC rotation, no IPs) plus optional RUM speed insights.
- **Managed services (`/_runway/*`)** — zero-ops same-origin KV and
  Blob storage per project (`runway service`, Services tab, MCP tools)
  with `rk_` secret and `rkp_` publishable tokens.
- **HTTP cron & scoped keys** — cron jobs run scheduled deploys or
  HMAC-signed HTTP requests (`kind: "http"`); `ak_` API keys can be
  scoped to one project and explicit capabilities (`read`, `deploy`,
  `env`, `manage`).
- **Live previews & site toolbar** — dashboard previews embed sites
  that emit `X-Frame-Options: DENY` via a private `preview-frame`
  route, and fall back to an Airfield diagnostic/OG card for non-HTML
  or failed deployments. The same-origin Runway site toolbar
  (`/_runway/toolbar/*`, `Alt+Shift+R`, or **Open site with toolbar**)
  exposes live stats, logs, redeploy, rollback, and reconcile directly
  on hosted pages.

- **Edge metadata headers** — every deployment receives
  `X-Runway-Deployment-Id`, `-Project-Id`, `-Environment`,
  `-Commit-Sha`, `-Deployment-Url`, and `-Instance`; client-supplied
  values are overwritten.
- **Manifest, usage, and public inspect** — `runway inspect --usage`
  (or `GET /deployments/{id}/manifest`) shows preset, runtime, aliases,
  env key names (never values), and build/artifact/log counters. Opt-in
  `public_inspect` exposes the manifest without auth.
- **Source pull** — `runway source pull <id> [--out file]` downloads
  the retained upload tarball; audit-logged as `deployment.source_pull`.
- **Destructive confirmations** — deletes with live dependents answer
  `409 requires_confirmation` with the affected list; CLI and dashboard
  show it before a second confirmation (`?confirm=true`).
- **Opt-in instance quotas** — admins can cap deploys/day per team,
  concurrent builds, and monthly bandwidth; `429` responses carry the
  bucket, current/limit, reset time, `Retry-After`, and a suggestion.
- **Agent docs** — instance serves `/llms.txt`, `/llms-full.txt`, and
  `/docs.json`; `runway link` writes `.runway/AGENTS.md` (refresh with
  `--force`); see `docs/limits.md`, `docs/vercel-migration.md`, and
  `docs/webmcp.md`.
- **KERN executor Level 2** — teams store encrypted KERN credentials
  at `/api/v1/teams/{id}/kern` (env fallback); static and server builds
  can dispatch to KERN, with server workspaces returned as an artifact
  and bound at `/app`. Dockerfile image builds stay local.
- **Dependency and self-sufficiency view** — superadmins can see live
  Postgres/Docker/Traefik probes, session-declared external services, and
  runtime base image override counts in **Settings -> Airspace & deps**, via
  `GET /api/v1/admin/dependencies`, `runway deps`, or MCP
  `get_platform_dependencies`; the full audit is served in-app at `/docs`.
- **Billing hooks** — optional `BILLING_WEBHOOK_URL` emits HMAC-signed
  `usage.rollup` snapshots when team usage is read.
