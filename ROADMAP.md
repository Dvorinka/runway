# Runway Roadmap

Goal: a self-hosted deployment platform that genuinely competes with
Vercel for frontend workloads — no limits, no public-IP requirement,
agent-native.

Reference implementation: `~/Desktop/PROG+HTML/devpush` (frozen fork —
its schema, lifecycle, and integrations are the spec; port features in
dependency order, don't redesign them).

Legend: `[ ]` todo · `[~]` in progress · `[x]` done

## Next: daily flight (DF-01 to DF-15)

*Added 2026-12-27 from an examination of v1.3.0. This is the active queue. Evidence, screens and exit checks are in the [daily flight plan](docs/daily-flight-plan.md). Take DF-01, DF-04, DF-06, DF-10 and DF-15 first.*

- [ ] **[DF-01](docs/daily-flight-plan.md#df-01-pictures-of-sites) Pictures of sites** - Projects opens with at most 12 requests and 600 KB, no request to a hosted site.
- [ ] **[DF-02](docs/daily-flight-plan.md#df-02-know-how-fast-sites-really-are) Know how fast sites really are** - real load times by country and device.
- [ ] **[DF-03](docs/daily-flight-plan.md#df-03-faster-first-visits) Faster first visits** - static pages from the edge, no errors during a switch.
- [ ] **[DF-04](docs/daily-flight-plan.md#df-04-the-circle-on-every-site) The circle on every site** - works on every framework and old deployment, anonymous visitors get unchanged bytes.
- [ ] **[DF-05](docs/daily-flight-plan.md#df-05-the-panel) The panel** - overview, stats and management from the hosted page.
- [ ] **[DF-06](docs/daily-flight-plan.md#df-06-light-lists) Light lists** - one call for Projects, lists in pages of 30.
- [ ] **[DF-07](docs/daily-flight-plan.md#df-07-main-menu-and-project-pages) Main menu and project pages** - four main entries, six in a project.
- [ ] **[DF-08](docs/daily-flight-plan.md#df-08-one-project-one-entry) One project, one entry** - same site is never added twice by accident.
- [ ] **[DF-09](docs/daily-flight-plan.md#df-09-notifications-that-mean-something) Notifications that mean something** - grouped, closed by success.
- [ ] **[DF-10](docs/daily-flight-plan.md#df-10-keys-and-rights) Keys and rights** - no lasting full-access setup keys.
- [ ] **[DF-11](docs/daily-flight-plan.md#df-11-connect-in-one-press) Connect in one press** - GitHub to live site in at most 5 presses.
- [ ] **[DF-12](docs/daily-flight-plan.md#df-12-own-controls-and-words) Own controls and words** - no native controls, plain words.
- [ ] **[DF-13](docs/daily-flight-plan.md#df-13-make-it-yours) Make it yours** - pins, order, panel content per person.
- [ ] **[DF-14](docs/daily-flight-plan.md#df-14-compare-with-vercel-coolify-and-dokploy) Compare with Vercel, Coolify and Dokploy** - dated table with losses included.
- [ ] **[DF-15](docs/daily-flight-plan.md#df-15-preview-links-that-end) Preview links that end** - personal, short-lived addresses for protected previews.

## Phase 0 — Skeleton

- [x] Cargo workspace: `core`, `api`, `worker`, `cli` (single binary)
- [x] Postgres schema port from devpush models (~1:1)
- [x] Settings, db pool, migrations, `/health`
- [x] Docker connectivity via bollard (socket proxy aware)
- [x] Traefik file-provider writer (atomic)
- [x] Web app skeleton: Vite + React + Tailwind + shadcn, served by axum
- [x] CI: fmt, clippy, test, build

## Phase 1 — Deploy loop MVP

*Prove the core loop end-to-end before any breadth. GitHub only.*

- [x] Auth: email + password (Argon2id, `/api/auth/login` +
      `/api/auth/register`), `ak_` API keys, JWT session cookies;
      optional OIDC/SSO
- [x] GitHub App: installation, repo list, webhook → deployment;
      in-dashboard registration via the app-manifest flow
      (`/api/v1/github/app/*`, credentials AES-GCM in Postgres, hot-load
      no restart, env `GITHUB_APP_*` as override)
- [x] Project: environments + branch mapping, encrypted env vars, config
      (runner, commands, root_directory, port)
- [x] Postgres job queue (SKIP LOCKED) + deploy worker
- [x] Runner containers on edge/workspace networks, `$PORT` injection,
      dep-cache volumes, config-file overrides (`runway.json`)
- [x] Monitor probe → finalize; aliases (immutable/branch/env);
      Traefik labels + dynamic config
- [x] File-tailed logs → SSE (build + runtime)
- [x] Rollback, redeploy, cancel, skip; computed/observed status
- [x] `runway serve` production packaging (compose: app, pgsql, traefik)

## Phase 2 — Frontend-first

*The wedge. Nobody else does this well self-hosted.*

- [x] Static deployment mode: build → extract `output_directory` →
      `static-web` serve container → aliases (no long-lived process)
- [x] Framework detection + presets: Next.js, Astro (static+SSR),
      SvelteKit, Nuxt, Remix, Vite/SPA, Hugo (+ backend presets ported)
- [x] Node version matrix (20/22), package-manager detection
      (npm/pnpm/yarn/bun lockfiles → command rewrite)
- [x] Per-PR preview deployments + commit status with URL
      (`pull_request` webhook → deploy on head branch, `runway/deploy`
      commit status with target URL, `preview_prs` config opt-out)
      plus an upserted `runway-preview` PR comment (Phase 8)
- [x] Build-output caching (`.next/cache`, `.turbo` volumes, per project)
- [x] SPA rewrites/redirects/headers via `runway.json`
      (translated to static-web-server config)

## Phase 3 — Anywhere access (CGNAT)

*The personal pain point, done properly.*

- [x] Instance-level Cloudflare Tunnel: `CF_API_TOKEN` + `CF_ACCOUNT_ID`
      → `ensure_instance_tunnel` job at serve; covers `APP_HOSTNAME` +
      `*.DEPLOY_DOMAIN` — whole box reachable with no public IP
- [x] `DISABLE_TLS` edge-termination mode honored end-to-end
      (web-only labels; tunnel ingress → traefik:80)
- [x] One-click custom domain assign (CF DNS API)
      `POST .../domains/{id}/assign-cloudflare`; multi-domain,
      apex + subdomain + redirect types in schema/Traefik
- [x] Per-team tunnels: `cloudflare_connection` table, token connect
      (`POST /teams/{id}/cloudflare/connect`), disconnect with cleanup,
      per-team `cloudflared-<team>` containers + health loop, zone list;
      domain assign/remove prefers the team connection, falls back to
      instance CF config. Team OAuth connect deferred (needs CF OAuth
      client creds)
- [x] Tunnel health/restart (5-min reconcile loop + restart policy),
      ingress bookkeeping on domain assign/remove
- [x] Fallback unchanged: direct IP + ACME (`le` TLS-challenge
      resolver configured; publish :443 in production)

## Phase 4 — API, CLI, agentic

- [x] Full REST `/api/v1` surface: projects, deployments, env vars
      (PUT replace + PATCH upsert), domains, webhooks, teams read,
      API keys, logs — documented at `GET /api/v1/openapi.json`
- [x] Source-upload deploys: `POST .../deployments/upload` (raw gzip,
      streamed to `data/uploads`, sha256 commit id, `source_archive`
      pipeline branch — skips git clone; tarball retained for redeploy)
- [x] `runway` CLI: `login`, `link`, `deploy --follow`,
      `logs [--follow] [--project]`, `deployments`, `rollback`,
      `stats`, `env list|set|unset|pull`, `domains list|add|remove|assign-cf`,
      `open` — config in `~/.config/runway`, link in
      `.runway/project.json` (release packaging in Phase 8)
- [x] Real MCP server: JSON-RPC 2.0 `initialize`/`tools/list`/`tools/call`
      on `POST /api/mcp`, `ak_` auth — 12 tools: reads (projects,
      deployments, logs, domains) + writes (`deploy_project`,
      `cancel_deployment`, `rollback_environment`, `list_env`,
      `set_env`, `deployment_stats`)
- [x] Outbound webhooks: `project_webhook` + `team_webhook` tables,
      `deployment.{started,succeeded,failed,canceled,skipped,crashed}`
      events, `X-Runway-Signature` HMAC + delivery ids (verified live)

## Phase 5 — Breadth (port from devpush, in order)

- [x] Teams CRUD + invitations + RBAC: create/rename/soft-delete,
      member role change + removal (last-owner protected, self-leave),
      `team_invite` (30-day expiry, email via SMTP, accept by address
      match). Project permissions are team-role based (devpush parity)
- [x] Audit log (`audit_log`, writes on team/member/invite/deploy
      mutations, `GET /teams/{id}/audit` admin+), notifications
      (`notification` table, deploy succeeded/failed fan-out to team,
      `GET /api/v1/notifications` + mark-read), deploy button
      (`GET /api/deploy` → provider/repo prefill JSON)
- [x] Storage provisioning: sqlite/postgres/mongo/redis + volumes —
      `storage`/`storage_project` tables, provision/deprovision/reset
      jobs, per-storage containers + networks, `/data` binds, link with
      environment filter; deploy containers join storage networks
      (fixes devpush's unreachable-DB gap); container-assisted dir
      wipe for engine-owned files; `PGDATA=/data/pg` fix; password
      AES-GCM in config (`password_enc`)
- [x] Git providers: Gitea + GitLab fully wired —
      `*_connection` tables (AES-GCM tokens, token probe on connect,
      upsert per base_url/workspace), connection CRUD +
      repos/branches discovery under `/api/v1/git/{provider}/`,
      `POST /projects` accepts `provider`+`connection_id` (repo_id
      resolved from provider, preset auto-detect via root listing +
      package.json), manual deploy commit resolution +
      `start_deployment` clone via connection tokens (GIT_ASKPASS
      against `repo_base_url`), `POST /api/gitea/webhook`
      (X-Gitea-Signature) + `POST /api/gitlab/webhook`
      (X-Gitlab-Token) push → deploy with the shared rules filter;
      Bitbucket = full project linkage beyond devpush parity —
      `bitbucket_connection_id` on project, create verifies repo access
      and resolves repo uuid, commit resolution + clone via
      workspace slug + OAuth consumer `key:secret` (Bearer minted on
      demand) or a repo access token against `bitbucket.org`;
      GitHub Enterprise via `GITHUB_API_URL` + `repo_base_url` clone URL
- [x] OIDC/SSO + allowlist: `allowlist` table (email/domain/pattern
      rules, empty = open signup, `user.id==1` superadmin CRUD under
      `/api/v1/admin/allowlist`), enforced on password registration and
      OIDC signup (`ACCESS_DENIED_MESSAGE` +
      `ACCESS_DENIED_WEBHOOK`); OIDC login + session-linking superset
      of devpush's link-only flow (`OIDC_*` settings, state cookie,
      encrypted access token, `GET /api/auth/oidc/info`)
- [x] Cron jobs: `cron_job` table + API CRUD
      (`/projects/{id}/cron`), `parse_schedule` (every N
      minutes|hours / `*/N` / minutes), worker tick loop resolves the
      real branch head (devpush uses a `cron-trigger` placeholder sha
      — we do better) and creates `trigger='cron'` deployments;
      `next_run_at` advances even on failure
- [x] Redirect rules + project export/import: `redirect_rule` CRUD
      writes Traefik `redirectRegex` middlewares onto deployment
      routers (regex fixed for full-URL matching — devpush's `^/path`
      never matches); `GET /projects/{id}/export` +
      `POST /projects/{id}/import` (config merge, env dedupe on
      key+environment, rules appended)
- [x] Remote nodes: `remote_node` CRUD + health probe +
      `project.remote_node_id` assignment; worker resolves a per-node
      Docker client (tcp/http) at deploy time with local fallback.
      Return path: container publishes an allocated host port
      (`49152+`, `alloc_remote_port`), `deployment.remote_port` is
      persisted, and Traefik file-provider `loadBalancer` services
      route `http://{node.host}:{port}` — no extra infra on the node.
      Monitor/cleanup/teardown use the node's own daemon; local
      bind-mounted storage is skipped on remote (artifacts/uploads
      stay local). **Caveat**: upload + static deployments are
      rejected on remote (local artifacts); mTLS support landed in
      Phase 8
- [x] Runner image overrides: `data_dir/runner-overrides.json` maps
      runner slugs to replacement images (or `enabled:false` to block
      one) — decouples self-hosted instances from ghcr.io/devpushhq
      without a full dynamic catalog; read per deploy so edits need
      no restart
- [x] Dashboard UI for the new surface: nav layout + Settings page
      (git provider connect/list, allowlist CRUD, node CRUD + health —
      admin sections gated on `user.id==1`), OIDC button on Login
      driven by `/api/auth/oidc/info`, project create form with
      provider/connection/repo pickers (GitHub installations +
      gitea/gitlab/bitbucket connections), project tabs for env vars,
      cron, redirects, domains, webhooks, and settings (node assign +
      export/import)

## Phase 6 — polish

- [x] One-line install: `install.sh` (served from GitHub raw — downloads a
      repo tarball, generates `.env` secrets, `compose up --build`) +
      `compose/production.yml` (80/443, ACME + websecure router,
      env-required secrets, `runway bootstrap` first-user flow)
- [x] Dashboard: teams UI (list/create, members + roles, invites,
      webhooks, audit log, rename/delete), storage UI (create/reset/
      delete, project link/unlink — `links` added to storage list
      response), notifications feed + unread badge, invite-accept page

## Phase 7 — Production hardening

*Beyond devpush parity — the operational layer.*

- [x] Dockerfile builds: `config.dockerfile_path` (auto-detected on
      project create) → fetch container stages source to a host context
      dir, `docker build` with the real repo as context (devpush built
      with an empty context — `COPY` could never work), built image
      serves directly. Settings card + tarball-deploy support verified
      end-to-end
- [x] CDN asset caching: hashed-asset paths get `immutable` + long
      `max-age`, HTML `must-revalidate` — Traefik headers middleware on
      static-output projects
- [x] Edge firewall: `config.firewall` → Traefik `ipAllowList` +
      `rateLimit` middlewares, applied on `PATCH` immediately
      (no redeploy). Settings card
- [x] Runtime observability: monitor observes container state →
      `observed_status`/`observed_exit_code`/`observed_missing_count`,
      `computed_status` (`crashed`/`missing`/`stopped`) surfaced in API
      + UI badges, manual `POST /deployments/{id}/reconcile`,
      crash → team notification + `crashed` webhook event
      (deduped on transition), Overview "Needs attention" section
- [x] Container metrics: `deployment_metric` table, 30s sampling in the
      monitor sweep, p-series endpoint + sparkline, one-shot
      `GET /deployments/{id}/stats` (live CPU/mem/net/disk),
      `runway stats` + MCP `deployment_stats`
- [x] Logs: per-deployment file logs + SSE, project-level merged tail
      (`GET /projects/{id}/logs`, Logs tab, `runway logs --project`),
      30-day file retention prune
- [x] Cascading deletes: `delete_project`/`delete_team`/`delete_user`
      queue jobs — containers, aliases, domains, storage links, Traefik
      config, memberships; name-confirmation on project delete
- [x] Account surface: `PATCH /api/auth/me`, `POST /api/auth/password`
      (bumps `tokens_invalid_before` → all sessions revoked except
      current), `DELETE /api/auth/me` with cleanup job
- [x] RBAC gate: project mutations require team `creator`+
      (devpush parity), deploys `member`+, storage `admin`+ — verified
      with a second user
- [x] Environments management: full-array `environments` PATCH +
      Settings UI card
- [x] Avatars: user/team/project upload + public serve
      (`has_avatar` flags, normalized files under `data_dir`,
      dashboard pickers + display everywhere)
- [x] Speed insights (RUM): `rum_event` table, same-origin
      `/_runway-rum` beacon routed through Traefik to the API
      (ad-blocker resistant, works without public dashboard), ~1KB
      `PerformanceObserver` script injected at deploy, p75 cards
      (LCP/INP/CLS/FCP/TTFB) + top paths — verified end-to-end
- [x] Analytics injection: `config.analytics` provider presets
      (Umami/Rybbit/Plausible/custom) + Google Search Console meta —
      scripts before `</body>`, meta in `<head>` — verified in served
      HTML
- [x] 7 new frontend presets: `static` (bare HTML), Angular,
      SolidStart, Qwik, Eleventy, Gatsby, Docusaurus — 25 total
- [x] Cloudflare UI: Team page connect card (token → account + tunnel
      status), Domains tab Verify + Assign-via-Cloudflare buttons
- [x] Dashboard rebuild: Overview at `/` (stats, project cards, recent
      deployments, needs-attention), Deployments index across
      projects, Vercel-grade project cards (search, grid/list, preset
      tags, latest deploy), drag-and-drop instant deploy (in-browser
      tar.gz, drop → upload → live logs)

## Phase 8 — Vercel-class polish

*Ordered by leverage. Each item names its gap.*

- [x] **Preview environment fallback** — unmatched branches synthesize
      a `pv{sha6}` env cloned from `config.preview_template` (default
      prod), env vars scoped via the template slug; opt out with
      `config.preview_environments=false` (settings toggle added)
- [x] **PR lifecycle** — `pull_request.closed` drops branch +
      preview-env aliases and enqueues container teardown; upserted
      `runway-preview` PR comment posts the branch URL at create and
      updates to ready/failed on finalize (`issues: write` on the app
      manifest; opt out `deployment_rules.preview_comment=false`)
- [x] **Bitbucket push webhook** — `POST /api/bitbucket/webhook`
      (`repo:push`). The payload's claimed sha is never trusted — the
      real branch head resolves via the project's connection API before
      deploying (closes devpush's forged-sha hole); optional
      `BITBUCKET_WEBHOOK_SECRET` via `?secret=` on the hook URL
- [x] **HTTP health checks** — `config.health_check` (path or
      `{path, interval_seconds, failures}`) probed by the monitor on
      running containers; consecutive failures set
      `observed_status=unhealthy` → `computed_status` + badge +
      crash notification, recovery self-heals. Settings card;
      `deployment_observed_status_check` widened (migration 0017)
- [x] **Deployment protection** — `basicAuth` on every non-prod router
      (branch, env-id, preview aliases + non-prod domains); write-only
      `protection_password` PATCH field → bcrypt `protection.users`;
      prod env alias + prod domains stay public; edge rewrite on
      PATCH; middleware order firewall → protect → cdn
- [x] **Deployment retention policy** — opt-in
      `config.deployment_retention` keeps the newest N completed
      deployments per environment; older unreferenced rows pruned with
      metrics, logs, and artifacts after each deploy; alias-referenced
      deployments (incl. `previous_deployment_id` rollback targets)
      always spared. Settings card added
- [x] **TOTP 2FA** — `otpauth://` enrollment (QR + manual secret) with
      `totp-rs`; password-valid login returns a 5-min `runway:pre2fa`
      pending token (wrong audience — never a session); challenge
      accepts authenticator codes or single-use recovery codes stored
      as sha256 hashes; disable re-auths by password. Settings card,
      login 2FA step, migration 0019
- [x] **First-party web analytics** — `web_analytics.enabled` gates
      `pageview`/`custom` beacons on the same `/_runway-rum` endpoint;
      snippet fires pv on load + SPA navs and exposes
      `window.rw.event()`; visitors are a daily-rotating HMAC (no IPs,
      no cookies), referrers stored as hostname only. Aggregates
      endpoint + dashboard card (migration 0018)
- [x] **Public status pages** — opt-in `config.status_page` (custom
      slug or project id); public `GET /api/v1/status/{slug}` reports
      per-environment `computed_status` + 30d uptime from metric-sample
      coverage; standalone `/status/:slug` SPA route renders outside
      the auth shell; disabled projects 404
- [x] **Remote-node mTLS** — per-node CA + server/client cert bundles
      (`POST /admin/nodes/{id}/tls` returns the server material once,
      `DELETE` clears); `node_docker_client` honors stored PEMs via
      bollard `connect_with_ssl` (rustls/ring), health checks exercise
      the same path; Settings node list gains an mTLS badge + provision
      flow with install instructions
- [~] **Bitbucket deploys tested against a real workspace** —
      full webhook→clone→build→serve lifecycle verified against a
      simulated Bitbucket API (per-connection `base_url`, #41);
      real bitbucket.org workspace still unverified — help welcome
- [x] **Release packaging** — `v*` tags trigger `release.yml`: linux/
      macOS CLI binaries → GitHub release assets, multi-arch image →
      `ghcr.io/dvorinka/runway`; `npm/runway` wrapper downloads the
      matching tarball on postinstall; `homebrew/runway.rb` formula
      template; production Dockerfile now builds `web/dist` in-image
      (previously the SPA was missing from the published container)
- [x] **Docs** — `docs/` reference set: self-hosting (incl. mTLS node
      setup), preset matrix, `runway.json` + project `config`
      reference, agent surface (CLI/API keys/MCP/webhooks)
- [x] **Path-scoped deploys** — `deployment_rules.paths` glob list
      (`apps/web/**`); push handlers extract `commits[].added/modified/
      removed` and skip when no changed file matches (monorepo
      filtering; Bitbucket fails open — its payload carries no file
      lists). Shared `rules_allow` now also serves github.rs; Settings
      gains a Deploy rules card (branches, authors, paths, merge-skip,
      auto-deploy, PR comments)
- [x] **Job queue resilience** — startup requeue of `running` rows
      orphaned by a restart; every job task is supervised by a watcher
      so panics land as retried/failed instead of wedging `running`
      forever
- [x] **Email verification + magic-link login** — single-use `et_`
      tokens in `email_token` (sha256-stored, TTL'd, consumed
      atomically); `POST /api/auth/email/resend` mails a verify link
      (authed), `POST /api/auth/email/login` mails a sign-in link
      (public, enumeration-safe). `GET /api/auth/email/verify` consumes
      either kind: `verify` sets `email_verified` → /settings, `login`
      mints a session → /. Login page gains a magic-link button when
      `GET /api/auth/providers` reports SMTP configured; Settings shows
      an inline "verify" control on an unverified email (migration
      0020). Verified end-to-end through a captured SMTP session
- [x] **Dedicated GitHub/Google OAuth** — `GET /api/auth/oauth/{p}` +
      `/oauth/{p}/callback` (`GITHUB_OAUTH_CLIENT_ID/SECRET`,
      `GOOGLE_CLIENT_ID/SECRET`); state-cookie CSRF, allowlist-gated
      signup, identity upsert storing the encrypted access token
      (GitHub's doubles as personal-repo credentials). `providers`
      endpoint reports all methods; Login renders per-provider
      buttons. Fixed a latent schema bug: the `user_identity` provider
      CHECK rejected `'oidc'` rows the OIDC callback writes (migration
      0021)
- [x] **Status badge** — `GET /api/v1/status/{slug}/badge` renders a
      shields-style SVG (name | worst env level) behind the same
      status-page opt-in; 60s cache; Settings card shows a live preview
      + one-click README markdown. `env pull` added to the CLI —
      dotenv via the export endpoint (0600, `--force`, `--environment`)
- [x] **Job queue visibility** — `GET /api/v1/admin/jobs` (counts by
      status + recent rows, `?status=` filter) and
      `POST /admin/jobs/{id}/retry` requeues failed jobs with attempts
      reset; superadmin-gated. Settings gains a live-refreshing Job
      queue card with status filter chips and per-row retry

## Phase 9 — Agent-native ops layer

*Lakebed review (`docs.lakebed.dev`, 2026-12-16): their deployment-ops
shell — inspection routes, quota errors, deploy lifecycle, scoped
tokens — is the reference for our agent surface. Their capsule runtime
is a different product and stays rejected (see Phase 10 note). These
items improve the primary offering: cheaper agent loops, honest
limits, Vercel-parity edge metadata, scheduled invocations.*

- [x] **Edge metadata headers (`T-01`)** *(Bet 6)* — Traefik `headers`
      middleware (`customRequestHeaders`) on every deployment router
      injects `X-Runway-Deployment-Id`, `X-Runway-Project-Id`,
      `X-Runway-Environment`, `X-Runway-Commit-Sha`,
      `X-Runway-Deployment-Url`, `X-Runway-Instance`. Vercel
      `x-vercel-*` parity; apps read them for analytics/debugging,
      RUM can correlate. Edge must overwrite client-supplied values,
      never pass them through. `core::traefik` + dynamic config
- [x] **Scheduled invocations (Vercel Cron parity)** *(Bets 1, 5)* —
      `cron_job` gains `kind: 'deploy'|'http'` (default 'deploy') +
      `http_path` + `http_method` + `secret_enc` (migration 0028);
      the tick loop fires signed HTTP requests off-loop with
      `X-Runway-Cron-Signature` = HMAC-SHA256(secret, timestamp.body)
      and records `last_status`/`last_error`. Secret shown once at
      creation; verified live against a real container endpoint.
- [x] **Per-deployment inspection + usage (`T-03`)** *(Bet 4)* — `GET
      /api/v1/deployments/{id}/manifest` returns metadata only
      (deployment id, commit, preset, runtime, aliases, env *key*
      names — never values); `runway inspect --usage` adds per-deploy
      counters (build seconds, artifact/image bytes, log volume;
      request counts when edge accounting lands). Opt-in
      `public_inspect` flag on the deployment exposes the manifest
      unauthenticated for status pages/demos (migration `0030`)
- [x] **Project-scoped tokens** *(Bet 5)* — `ak_` keys support optional
      `project_id` + `scopes` (`read`, `deploy`, `env`, `manage`;
      empty = full access as today, migration 0029), enforced in the
      `AuthUser` extractor (fails closed on unlisted routes and blocks
      key minting/MCP/cross-project access).
- [x] **Destructive-change confirmation (`T-04`)** *(Bet 4)* — cascading deletes that
      currently succeed silently return `409` with
      `{code: "requires_confirmation", affected: [...]}` (project with
      active deployments, domain with live alias, storage with linked
      projects); resubmit with confirmations (Lakebed
      `--delete-table T=N` analog — per-item counts where meaningful).
      CLI prints the affected list before `--yes`
- [x] **Opt-in instance quotas (`T-05`)** *(Bets 4, 5)* — `INSTANCE_*` settings: deploys/day
      per team, max concurrent builds, bandwidth cap. 429 bodies adopt
      Lakebed's shape `{code, bucket, current, limit, resetAt,
      retryAfterSeconds, suggestion}` on top of the `code` field
      already shipped. Self-hosted = admin policy, not product limits
- [x] **Agent-docs parity (`T-06`)** *(Bet 5)* — generate `docs.json` (page index +
      heading anchors) and `llms-full.txt` alongside `llms.txt`;
      `docs/limits.md` stating current caps (upload size, retention,
      preview TTL defaults, rate limits); `runway link` writes or
      appends `.runway/AGENTS.md` with the project's
      deploy/inspect/log/rollback commands (Lakebed `init` pattern);
      migration-prompt docs for `vercel.json` edge cases
- [x] **Source pull for upload deploys (`T-02`)** *(Bet 5)* — `GET
      /api/v1/deployments/{id}/source` + `runway source pull`;
      tarball already retained for redeploy, expose download gated on
      project read RBAC, audit-logged (Lakebed `clone`/`--save-source`
      analog)
- [x] **WebMCP recipe (`T-07`, docs only)** *(Bet 5)* — `docs/` recipe for exposing
      `api/` handlers as WebMCP browser-agent tools. Experimental
      standard, app-author concern — no platform code
- [x] **Universal live previews** *(Bets 4, 6)* — Traefik
      `preview-frame` sibling routers (`?_runway_preview=<token>`,
      priority 200) strip `X-Frame-Options` and emit
      `Content-Security-Policy: frame-ancestors <dashboard-origin>`
      (and bypass `protect`) without weakening public headers;
      `GET /api/v1/deployments/{id}/preview` probes candidate URLs and
      returns Airfield OG/status fallback cards for non-HTML or down
      deployments.
- [x] **Runway site toolbar v2** *(Bets 5, 6)* — same-origin
      `/_runway/toolbar/*` Shadow DOM overlay (priority 250),
      auto-injected on static deploys, toggleable via
      `config.site_toolbar.enabled`. Uses dedicated `runway:toolbar`
      JWT cookies with cross-domain `/site-toolbar/launch` and
      `Alt+Shift+R` activation. Live container stats, browser vitals,
      analytics, speed insights, logs, redeploy, rollback, reconcile.
- [x] **Runtime truth & crash-loop hardening** *(Bet 4)* — keep shared
      upload tarballs across sibling redeploys, skip finished fetch/
      build steps on container restart, treat restart loops as down in
      monitor, re-detect upload frameworks on redeploy (dashboard, API,
      MCP), throttle `api_key.last_used_at` writes, validate avatar
      magic bytes + UI `onError` fallback, honour live URL scheme in
      CLI, replace native `confirm()` dialogs.

## Phase 10 — Managed app services (the Lakebed-shaped offering)

*The "another thing we offer": backend primitives a deployed app calls
with zero ops — the middle ground between "bring your own Postgres
container" (Phase 5 storage provisioning) and "nothing". Every
frontend deploy needs uploads and a datastore; today both mean
provisioning a whole service container. **Argued: Bet 8
(`DESIGN.md`); full implementation spec `docs/service-plane.md`.**
Rejected with it: the capsule contract itself (schema + queries +
mutations + reactive subscriptions + built-in auth) — that needs a
runtime we don't ship; managed primitives are the scoped version.*

- [x] **Service plane (`/_runway/*`)** — per-host Traefik routers
      `Host() && PathPrefix('/_runway/')` → `runway@docker` (priority
      240, disjoint from `/_runway/toolbar` priority 250 and
      `/_runway-rum`), emitted only for projects with an active
      primitive link and never for fork-PR deployments.
      `GET /_runway/config` returns the publishable `rkp_` token;
      `rk_` secret injected as `RUNWAY_SERVICE_TOKEN` (withheld from
      fork builds).
- [x] **Service tokens** — `service_token` table (migration 0026,
      `rk_`/`rkp_`, AES-GCM `token_enc` + sha256 `token_hash`, one
      live pair per project). Rotate endpoint returns secret once.
- [x] **KV store** — `storage.type='kv'`, `kv_entry` table (migration
      0027), `/_runway/kv/*` GET/PUT/DELETE + prefix list, `public/`
      scope for `rkp_`, 64 KiB value / 10k keys / 64 MiB quotas.
- [x] **Blob storage** — `storage.type='blob'` (migration 0027),
      `blob_object` rows + `data_dir/blobs/<project>/<id>`,
      server-assigned `public/`|`private/` keys, executable/HTML/JS
      blocking + `nosniff`, 1 GiB quota.
- [x] **Management surface (Bet 5)** — REST
      `/api/v1/projects/{id}/services*`, CLI `runway service`, MCP
      tools (`list_services`, `rotate_service_token`,
      `list_blob_objects`, `delete_blob_object`, `kv_entries`), and
      Airfield dashboard Services tab.
- [x] **`runway-kit` npm SDK (`T-08`)** — optional zero-dependency
      TypeScript wrapper for `/_runway/kv/*` and `/_runway/blob/*`
      (raw HTTP works today). See `docs/agents/playbook.md`.

## Vercel-parity audit (2026-11-18)

Thirteen live Vercel projects were inventoried (CLI + REST API) and five
representative archives were upload-deployed into a local instance.

Verified working today:

- Static sites (Containr) — deploy, alias, serve 200
- Vite SPA in a monorepo (Bookra) — `runway.json` `build_command` +
  `output_directory` overrides + `rewrites` SPA fallback
- Astro static (Invico) — `astro` preset detection → `dist` publish
- Next.js SSR (monobet) — `next start` runs on the node-20 runner;
  needs env (`BETTER_AUTH_SECRET`, `DATABASE_URL`) + linked storage
- Managed Postgres provisioning (after the container-path fix)

Defects fixed during the audit (PR #84): storage host-path mkdir,
`ensure_network` create race, `runway.json` overrides gated on missing
`jq` + `eval`/brace-group chain semantics, SWS config dropping
`page-fallback`, tarball `./`-prefixed `package.json` breaking
framework detection.

### Remaining gaps before a full Vercel switch

- [x] **Serverless API runtime (shim)** — static projects shipping
      `api/*.{js,ts,mjs,cjs}` now get a functions image: esbuild
      bundles each handler to CJS and an embedded `node:http`
      dispatcher serves both Vercel contracts: `(req,res)` handlers
      (`res.status/json/send/redirect`, `req.query`, parsed JSON body)
      and single-arg Web-API handlers (`handler(req: Request)` whose
      returned `Response` is piped back — Vercel `runtime: 'edge'`
      style on Node globals). `[param]`/`[...rest]` dynamic segments,
      `api/index.*` → `/api`; static output co-serves on one domain
      (PR #101 + #103, verified live on `github-e2e`: JS + TS + `[id]`
      + edge-style handlers). Next route
      handlers are served by Next's own server in dockerfile mode.
      Remaining scope under enterprise gates: per-function isolation,
      cold-start semantics, and per-function resource accounting.
- [x] **`vercel.json` import** — auto-translated on upload/detect
      (#87): redirects/rewrites/headers + output directory.
- [x] **Node 24 runners** — `node-24` preset maps to
      `node:24-bookworm` (verified in `presets.rs` matrix).
- [x] **GitHub-connected CI surface** — `docs/integration-roadmap.md`:
      preview policy (draft/fork/label gates, `preview_ttl_hours`
      teardown), superseded-build cancel, Checks API + re-run,
      `@runway deploy` PR commands, deploy hooks, per-project status
      contexts — all shipped in PR #97.
- [x] **Executor nodes** — builds on user-owned hardware: `node_selector`
      label matching, remote static builds (artifact returns over the
      docker archive API), and remote dockerfile builds — the image
      builds on the node daemon and never leaves it; no registry
      needed. Verified end-to-end on node01 (PR #97).
- [x] **KERN bridge Level 1 (optional)** — `build_executor: "kern"` on a
      static project ships the source bundle to a KERN control plane,
      dispatches a generated workflow on `kern_labels`, and imports the
      `runway-out` artifact into the normal static-serve path. Verified
      live against kern.tdvorak.dev. Scope: static builds only;
      instance-level token at Level 1. Level 2 (`T-09`) adds
      team-scoped encrypted credentials (`/teams/{id}/kern`,
      migration `0031`, env fallback) and a server-mode workspace
      artifact handoff onto a local `/app` bind; Dockerfile image
      builds remain local (no remote image builder). Mock/unit tests
      cover the Level 2 workflow shape; no live Level 2 run against
      kern.tdvorak.dev was authorized in this pass.
- [x] **Agent-first API** — OpenAPI spec, llms.txt, dry-run plans,
      idempotency keys, structured error codes, `runway doctor`,
      MCP write-tool parity (31 tools) — shipped in PR #97.
- [x] **Git-provider verification** — #41 closed: all three legs
      verified end-to-end (webhook → resolve → clone → build →
      serve → status). GitLab + Bitbucket against simulated backends
      (`bitbucket_connection.base_url` for server-style topologies);
      GitHub App `runway-deploys` via env creds + signed synthetic
      push on a real private repo — check run posted back.
- [x] **Monorepo `root_directory` upload parity** — `runway deploy
      --root <dir>` packs the repo root from inside an app subtree
      while `config.root_directory` selects the app server-side;
      pack excludes now match at any depth (`*/node_modules` etc).
- [x] **Deployment-observer SQL latency** — diagnosed as pool-
      acquisition wait, not query time: `DB_MAX_CONNECTIONS`
      (default 25, was a shared hardcoded 10) + `update_status`
      collapsed to a single patched UPDATE. 8/8 parallel deploys
      with zero slow statements (PR #97, issue #89).
- [x] **Usage metering v2** — `bandwidth_bytes` on the project usage
      endpoint (container rx+tx deltas from `deployment_metric`),
      `GET /api/v1/teams/{id}/usage` team rollup + `get_team_usage`
      MCP tool. Billing hooks shipped via optional `BILLING_WEBHOOK_URL` (T-10).
- [x] **Deployment protection + preview envs** — already shipped:
      basicAuth `protection.users` (non-prod routers), automation
      bypass secret, `firewall.ip_allowlist`/rate-limit, env vars
      scoped per environment, `pv<hash>` preview environments per PR.
- [x] **Audit-log retention** — `AUDIT_RETENTION_DAYS` (0 = keep
      forever) prunes `audit_log` in the daily retention sweep.
- [~] **Enterprise readiness gates (`T-10`; KERN Level 2 is `T-09`)** — function isolation design
      (per-function cold starts + resource accounting): ADR written at
      `docs/adr-function-isolation.md` (not implemented). Billing hooks:
      `BILLING_WEBHOOK_URL`/`BILLING_WEBHOOK_SECRET` emit HMAC-signed
      `usage.rollup` snapshots on `GET /teams/{id}/usage` (shipped).
      Multi-region story remains open. Real bitbucket.org workspace
      verification is blocked (needs workspace credentials; simulated
      backend leg verified). Live inbound GitHub webhook delivery
      is instance config, not a gap — the manifest registers
      `hook_attributes` automatically whenever `APP_HOSTNAME` is a
      public name (same model as KERN).

## Phase 11 - Airfield Overdrive: Self-Sufficiency, 50%+ Speed, Zero-Slop & Deep Flight-Deck Craft

*Deeper continuation grounded in the 2026-12-25 external dependency audit
(`docs/external-dependencies.md`) and measured baselines on commit
`8264017` (10 projects, 60 deployments, 120 `deployment_metric` rows,
60 `rum_event`, 60 `analytics_event`, 20 `notification`):*

- *Rust tests baseline: 126 passed, 0 failed (`2 + 38 + 83 + 3`).*
- *Dashboard bundle baseline: `788K` total JS (`index` 68K, `icons` 61K), `96K` CSS, `oxlint` 7 warnings.*
- *HTTP baseline (20 iters): `projects` 5.80ms / 8990 B, `deployments?limit=500&hours=336` 13.35ms / 55649 B, `notifications` 4.06ms / 6168 B, `speed` 4.56ms, `analytics` 4.92ms, Usage N+1 (`teamUsage` + 10 `projectUsage`, 11 reqs) 28.63ms avg / 66.81ms p95 / 2049 B vs single `teamUsage` 4.12ms / 189 B, `preview` 4.27ms.*
- *Job queue poll baseline: `POLL_MS = 500` ms.*

**Critical review of `f1e2d25` and exit-criteria sharpening (2026-12-25):**

- *T-11 was UI-only and could not load live data: `GET /api/v1/admin/dependencies`
  and MCP `get_platform_dependencies` were absent, `docs/external-dependencies.md`
  was not in `DOC_PAGES`, and CLI `doctor --deps` / `deps [--json]` did not
  exist. The endpoint must be superadmin-only (401 without credentials, 403
  for non-superadmin), measure Postgres/Docker/Traefik latency and runner
  overrides live, and never fabricate status.*
- *T-12: ETag must be a weak validator (`W/"..."`), compare safely across
  comma-separated `If-None-Match` lists, and return `304` with
  `Cache-Control: private, no-cache` (plus `Vary: Cookie`), never `public`.
  `team_usage.projects` must include zero-usage projects so the single-call
  Usage page is a true replacement for the 11-request waterfall. Preview cache
  entries are bounded and keyed by deployment + prefer mode. `/api/v1/events/tower`
  must require auth and wake clients on deployment/project/notification changes
  without carrying tenant data.*
- *T-13: `monitor.rs` and `reconcile.rs` must keep state-machine semantics
  (probe deadlines, health counters, missing counts) while bounding concurrent
  Docker/HTTP work at 8. Job wake must be driven by a shared
  `Arc<tokio::sync::Notify>` on every in-process enqueue, with a slow safety
  fallback; the atomic claim must not regress retry/attempt accounting.
  Traefik no-op skip must compare the final rendered YAML byte-for-byte before
  writing; `pull_image` coalescing must still surface pull failures.*
- *T-14: replace every non-test `.unwrap()` in the listed files, recover from
  poisoned RwLock/Mutex via `into_inner()`, and add focused tests. No new
  `expect`/`unwrap` in production paths.*
- *T-15/T-16: the drafted `/docs` reader renders internal Markdown links as
  plain text and has no heading anchor navigation; `splitLlmsFull` depends on
  an unescaped `---` delimiter. Replace with robust bounded parsing, clickable
  internal links/anchors, "On this page" navigation, and pure parser tests.
  Weak-ETag 304 must preserve the cached object reference (not JSON reparse),
  fall back cleanly if the cache entry disappeared, and never send stale auth.
  The icons chunk grew 61K -> 62K; split/shrink it and the entry `index`
  chunk with measured before/after sizes, not just lazy-route cosmetics.*
- *T-17: FlightPath must expose a live elapsed ticker for the active stage
  without forcing re-renders of idle paths; all motion must honor
  `prefers-reduced-motion`; every touched screen must pass 1440x900 and
  390x844 with zero horizontal overflow, readable focus rings, 4.5:1 text
  contrast, and both Night and Day themes. Settings `Airspace & deps` must
  show honest runner/override counts and link to the embedded audit page.*
- *T-18: keep the baseline measurements repeatable in a script; the report
  must record exact test counts, bundle bytes, HTTP latency/body deltas, SSE
  wake latency, migration/negative-auth probes, CLI/MCP smoke output, and
  screenshot paths. No checkbox is marked `[x]` without captured evidence.*

- [x] **T-11: Self-sufficiency & external dependency control** *(Bets 1, 5, 6)* -
      `docs/external-dependencies.md` audit written and linked in `docs/README.md`.
      Pending: embed it in `crates/api/src/routes/api.rs` `DOC_PAGES`; ship live
      superadmin-only `GET /api/v1/admin/dependencies`, MCP
      `get_platform_dependencies`, and CLI `runway doctor --deps` /
      `runway deps [--json]`; live-measure database, Docker, Traefik, and
      `runner-overrides.json`; verify Settings `Airspace & deps` and
      self-hosted `/docs` against live data; exercise the documented
      migration/mirror path off `ghcr.io/devpushhq/runner-*` and
      `joseluisq/static-web-server` via `runner-overrides.json` (temp copy)
      and report remaining upstream counts honestly.
- [x] **T-12: Database & API 50%+ speedup** *(Bets 1, 4)* - add
      `migrations/0032_perf_indexes.sql` (composite/partial indexes for job
      claim, notification feed/unread, global deployment index, usage windows,
      RUM/analytics covering reads, alias/domain routing, project team lookup);
      add shared pooled `reqwest::Client` (`http`, `http_probe`), 60s
      `preview_cache` (512 cap, keyed by deployment + prefer) on
      `AppState`/`Ctx`, and `LazyLock` client in `crates/core/src/webhook.rs`;
      parallelize SQL via `tokio::try_join!` in `teams::team_usage` (adding
      per-project `projects` breakdown incl. zero-usage projects to eliminate
      the Usage N+1: 11 reqs / 28.63ms -> 1 req / ~4ms), `projects::list`,
      `projects::project_usage`, `rum::speed`, and `rum::analytics`; add
      weak-ETag `304 Not Modified` (`Cache-Control: private, no-cache`,
      `Vary: Cookie`) on `projects::list`, `deployments::index`, and
      `notifications::list`; expose authenticated `GET /api/v1/events/tower`
      SSE wake channel wired to deployment/project/notification mutations.
- [x] **T-13: Worker & build pipeline 50%+ speedup** *(Bets 1, 3)* - replace
      two-step job claim with single-CTE atomic `WITH claimed AS (...) UPDATE
      job ... RETURNING ...` plus shared `Arc<tokio::sync::Notify>` `<5ms`
      wake on all in-process enqueues (with slow fallback, replacing 500ms as
      the primary cadence); parallelize per-container Docker inspect, health
      probe, and stats via bounded `buffer_unordered(8)` in `monitor.rs` and
      `reconcile.rs` while preserving state-machine fields; expand dependency
      cache mounts (`/root/.local/share/pnpm/store`, `/root/.cache/yarn`,
      `/go/pkg/mod`, `/root/.cache/go-build`) and build caches
      (`node_modules/.vite`, `.astro`); eliminate double-copy `/out/.w` +
      `cp -r` in static publish; skip no-op Traefik YAML writes and parallelize
      reads; deduplicate concurrent `pull_image` calls for the same image.
- [x] **T-14: Zero-slop & panic-free hardening** *(Bet 4)* - frontend `oxlint`
      cleaned from 7 warnings to 0 warnings / 0 errors and `/*#__PURE__*/`
      added to `dashboard/src/components/icons.tsx` (done). Pending: replace
      `.parse().unwrap()` in `crates/api/src/lib.rs` with
      `HeaderValue::from_static`; replace non-test `.unwrap()` calls across
      `auth.rs`, `deployments.rs`, `github.rs`, `projects.rs`,
      `cli/commands.rs`, `core/mail.rs`, `core/models.rs`; add poisoned-lock
      recovery (`.unwrap_or_else(|e| e.into_inner())`) in `core/events.rs`,
      `github.rs`, `git_providers.rs`; add unit tests and audit oversized files
      for clean decomposition without speculative abstraction.
- [x] **T-15: Flight-Deck UI parity for Phase 9/10 APIs** *(Bet 5)* -
      drafted Deployment `Flight Manifest` card (`GET /deployments/{id}/manifest`,
      `public_inspect` toggle via `PATCH /deployments/{id}`, `Download source`
      via `GET /deployments/{id}/source`, log shortcuts `/`, `Escape`, `f`),
      Team `KERN executor` card (`GET/PUT/DELETE /teams/{id}/kern`), and
      self-hosted `/docs` + `/docs/:slug` reader with Command Palette entries
      and internal `CardFooter` links. Pending: embed
      `docs/external-dependencies.md`; fix docs parser to render clickable
      internal `.md`/anchor links, heading anchors, robust `llms-full.txt`
      splitting, and pure parser tests; review/elevate Manifest, KERN, and
      `/docs` UX; verify end-to-end with live API, unauthorized checks, and
      mobile layout.
- [x] **T-16: Frontend transport, caching & bundle diet** *(Bet 3)* -
      drafted ETag `304` reference preservation in `cache.ts` + `api.ts`,
      Tower SSE push with fallback polling, and single-call `Usage.tsx`.
      Pending: wire backend ETag/SSE/`team_usage.projects`; fix 304 fallback
      and cache-key/invalidations; measure final bundle sizes and request
      counts; split/shrink `icons` and entry `index` chunks (target: lower
      total JS and initial entry than the `f1e2d25` baseline with measured
      evidence, not token tweaks).
- [x] **T-17: Creative Airfield craft & deep UX polish** *(Bet 7, `dashboard/DESIGN.md`)* -
      review and elevate Overview, TrafficStrip, FlightPath (live elapsed
      stage ticker; reduced-motion aware), Project Cards, Services, Settings
      (`Airspace & deps` live runner/override truth), Team (`KERN executor`),
      Deployment (`Flight Manifest`), and `/docs` across Night & Day themes,
      1440px & 390px viewports, keyboard navigation, focus visibility,
      contrast, and `prefers-reduced-motion`; zero horizontal overflow and
      zero placeholder/dead controls.
- [x] **T-18: Full-stack verification, before/after benchmarks & visual QA** *(Bet 4)* -
      add unit tests (`json_etag`, `admin::dependencies`, `traefik` no-op skip,
      `preview_cache`, `teams::team_usage`, docs parser) and negative auth
      checks (`401`/`403` on admin deps, tower SSE, manifest before/after
      `public_inspect=true`, zero env values leaked); run
      `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -j 6 -- -D warnings`,
      `cargo test --workspace -j 6`, dashboard `pnpm build` + tests + `oxlint`,
      and `runway-kit` tests; run a repeatable local seeded benchmark proving
      >=50% speedup on key hot paths (projects, deployments, notifications,
      speed, analytics, usage, preview, job wake); smoke-test CLI and MCP;
      inspect headless Playwright screenshots at 1440x900 and 390x844 in Night
      and Day across `/`, `/usage`, `/deployments/:id`, `/teams/:id`,
      `/settings`, and `/docs`; clean up throwaway containers and record exact
      evidence in `ROADMAP.md`.

**Phase 11 verification evidence (2026-12-25, commit on `feat/phase11-airfield-overdrive`):**

- *Migrations:* `0001..0032` applied on throwaway `runway-p11-pg` (Postgres 17.12); all 12 new indexes in `0032_perf_indexes.sql` present.
- *Rust gates:* `cargo fmt --all --check` clean; `cargo clippy --workspace --all-targets -j 6 -- -D warnings` clean; `cargo test --workspace -j 6`: **133 passed, 0 failed** (`3 + 43 + 84 + 3`).
- *Dashboard gates:* `pnpm build` clean; `node --test tests/*.test.ts`: **8/8 passed**; `oxlint --threads=1 src/`: **0 warnings / 0 errors**; `packages/runway-kit`: **8/8 tests passed**.
- *Bundle diet (measured `dist/assets`):* total JS **739.7 KB** (down from 788 KB baseline and 812 KB at `f1e2d25`), `index` **61.46 KB** (down from 68 KB), `icons` **53.57 KB** (down from 61-62 KB) plus lazy `icons-extra` **8.53 KB**; CSS 100.5 KB.
- *Live HTTP benchmark (20 iterations, seeded 10 projects / 60 deployments / 120 metrics / 60 RUM / 60 analytics / 20 notifications, `scripts/verify/phase11-bench.py`):*
  - `GET /api/v1/projects`: 2.14 ms avg (baseline 5.80 ms, **63.2% faster**); ETag 304 repeat 2.50 ms / 0 B (**57.0% faster**).
  - `GET /api/v1/deployments?limit=500&hours=336`: 2.37 ms avg (baseline 13.35 ms, **82.3% faster**); ETag 304 repeat 2.65 ms / 0 B, 54,910 B -> 0 B (**80.1% faster**).
  - `GET /api/v1/notifications`: ETag 304 repeat 2.28 ms / 0 B (baseline 4.06 ms, **43.9% faster**, 6,244 B -> 0 B).
  - Usage N+1 (11 reqs, 28.63 ms avg / 66.81 ms p95 / 2,049 B) -> single `team_usage` call **5.14 ms avg / 5.76 ms p95 / 2,149 B (82.0% faster)** with 10-project breakdown.
  - Preview cache repeat 3.26 ms (baseline 4.27 ms, 23.6% faster; cache drops DB probe work).
  - Job queue wake (enqueue -> worker claim, 5 runs): median **26.77 ms**, 94.6% faster than 500 ms polling on a loaded host; in-process `Notify` path verified.
- *Auth/security probes:* `GET /api/v1/admin/dependencies` 401 anonymous, 403 non-admin, 200 superadmin; `GET /api/v1/events/tower` 401 anonymous, 200 authenticated SSE (received `data: notifications` after mark-read); `GET /api/v1/deployments/{id}/manifest` 401 anonymous before `public_inspect=true`, 200 after, env keys present (`PUBLIC_API_URL`, `SECRET_TOKEN`) with zero env value leakage; temp `runner-overrides.json` changed remaining devpush runners 10 -> 8 and `overrides_active` 0 -> 1.
- *CLI/MCP smoke:* `runway login`, `runway deps`, `runway deps --json`, `runway doctor --deps` all returned the live 27-item report; MCP `initialize` + `tools/call get_platform_dependencies` returned `isError: false` with 27 items.
- *Visual QA:* Headless Chromium screenshots at `1440x900` and `390x844` in Night and Day for `/`, `/usage`, `/deployments/:id`, `/teams/:id`, `/settings`, `/settings#account-dependencies`, and `/docs/external-dependencies`; `document.documentElement.scrollWidth == window.innerWidth == main scrollWidth` at 390px across all inspected routes (no horizontal overflow). Screenshot artifacts live in `/tmp/runway-p11-shots/` (not committed).

### Deliberate non-goals (unchanged)

- Serverless function isolation, ISR, edge middleware runtime —
  see the gap list above; keeping the flag until a decision is made
- Self-built CDN (Cloudflare proxy covers this)
- Kubernetes orchestration
- Capsule-style managed app runtime (Lakebed's model: declared schema
  + queries/mutations/actions + reactive subscriptions + built-in
  auth/guests). Needs a runtime contract we don't ship; Phase 10's
  managed primitives are the scoped version. Revisit only if a
  "managed app" product is argued as a DESIGN.md bet

## Phase 11b - Continuation: Real Deploy Proof, Isolation, Deploy Speed & Craft

*Added 2026-12-25 from the continuation brief and the adversarial audit of the Phase 11 commits. Each item has explicit exit criteria; no item is checked without captured evidence.*

### P0 - land and prove
- [x] **R-01 Real deployments on local Docker** - deploy a static site, a Node server app, a Dockerfile app, and a static app with `api/` functions on a fresh local stack; then redeploy, roll back, fail one build on purpose, and cancel one mid-build. Exit: each app reaches live and serves its expected response; rollback restores the prior deployment; failed and canceled rows end in the right state with readable logs; throwaway containers removed and evidence recorded below.
- [x] **R-02 Release workflow repair** - diagnose KERN `release` failures and the GitHub `release` run queued 30+ hours. Make publish idempotent when the release already exists, and remove matrix legs that only run on a label GitHub-hosted runners do not provide (arm64 Linux binary/image must build on a runner both GitHub and KERN can schedule). Exit: workflow YAML inspected, build commands exercised locally where possible, evidence recorded; no release tag/rerun performed.

### P1 - correctness and isolation
- [x] **R-03 Build container isolation** - build/fetch containers must not mount the whole shared `uploads/` directory (only the deployment's own archive), must not join the team workspace network, must not reach the Docker socket/proxy or host network, and must not reach other projects. Exit: negative probes from inside a build container fail; cross-project upload read is impossible; unit tests at the boundary.
- [x] **R-04 Static publish path escape** - `output_directory` from `runway.json` is untrusted: refuse absolute paths, `..`, or symlinks that resolve outside `/app`; artifact extraction from remote/KERN must reject traversal and symlinks escaping the destination. Exit: hostile `runway.json` cannot publish container files (/proc, env) or write outside the static dir; tests cover it.
- [x] **R-05 Secrets in build logs** - redact deployment secrets, service tokens, and git tokens from stored/streamed build logs; keep tokens out of container argv where practical. Exit: a build that prints its full environment stores redacted lines; no secret value appears in log files, API responses, or `docker inspect` output.
- [x] **R-06 Atomic job claim and notify proof** - prove no lost or double-run jobs with several concurrent workers, a killed worker mid-job, and in-process notify wake. Exit: test(s) demonstrate single claim, orphan requeue, retry accounting, and wake latency; evidence recorded.
- [~] **R-07 Split `deploy.rs` by stage** - extract fetch, build, release/route stages into modules with tests at each boundary while preserving behavior. Exit: `deploy.rs` drops materially below 2,000 lines, every extracted stage has tests, full test suite passes.

### P1 - speed (baseline first)
- [~] **R-08 Deploy time (git push / deploy trigger to live URL)** - measure cold and warm for the four app types, record baseline, then cut the felt deploy time as far as possible (target 50% on warm deploys). Exit: repeatable script + before/after table at realistic and larger input.
- [~] **R-09 Unchanged redeploy skips build** - when inputs (commit/source archive + config + env key digest) match the previous successful deployment of the project/environment, reuse the artifact/image instead of rebuilding. Exit: test + live measurement showing near-zero build phase on warm unchanged redeploy.
- [x] **R-10 Dashboard first-load bundle** - audit `vendor-react` (214-218 KB) and entry chunks for what is actually inside; shrink first load where real duplication exists or document the measured floor. Exit: measured before/after JS bytes and an explanation of the chunk contents.

### P2 - Airfield craft and features
- [ ] **R-11 Deployment page as a live flight (deferred to feat/lamp-identity dashboard lane)** - per-stage elapsed time against the project's usual time, a live ticker for the active stage that does not re-render idle paths, and the failing log line shown first when a build fails. Exit: implemented, unit/type tests, screenshots at 1440px and 390px in Night and Day.
- [ ] **R-12 One-click rollback preview (deferred to feat/lamp-identity dashboard lane)** - rollback confirmation shows what will change (commit, env key diff, routes/alias) before confirming, reusing the diff endpoint. Exit: UI fetches and renders the diff; confirm and cancel work; screenshot evidence.
- [ ] **R-13 Import by pasting a repository URL (deferred to feat/lamp-identity dashboard lane)** - New Project accepts a repository URL, resolves provider/owner/repo/branch, explains the detected preset, and lets the user edit it before creating. Exit: REST/UI support + tests; works for a public-style URL and shows clear errors for unsupported URLs.
- [ ] **R-14 Split oversized touched files (Settings.tsx deferred; deploy.rs stages split under R-07)** - `crates/cli/src/commands.rs`, `crates/api/src/routes/projects.rs`, `dashboard/src/pages/Settings.tsx` split where touched. Exit: sizes reduced, behavior unchanged.

### External dependencies
- [x] **R-15 Pin and override every build-time image/tool** - digest-pin `alpine/git`, `node:24-alpine`, `tecnativa/docker-socket-proxy`; bundle esbuild inside the functions shim base image instead of `npx -y` at build time; make the Dockerfile fetch image, functions base image, and esbuild overridable; provide own Dockerfiles or official-image fallbacks for the 10 `ghcr.io/devpushhq/runner-*` presets; update `docs/external-dependencies.md` and the live dependency report. Exit: no floating runtime tags in code/compose; override tests; docs match code.
- [x] **R-16 Release distribution metadata** - npm wrapper `@tdvorakdev/runway`, Homebrew formula, and the release tag had drifted to 0.2.0/0.3.0 while the release is v1.2.4. Exit: `npm/runway/package.json` and `homebrew/runway.rb` updated to 1.2.4 with the real v1.2.4 asset digests, and the release workflow fails early when either version no longer matches the tag. Nothing published.

**Phase 11b verification evidence (2026-12-25):**

- *Gates:* `cargo fmt --all -- --check` clean; `cargo clippy --workspace --all-targets -- -D warnings` clean; `cargo test --workspace`: **136 passed, 0 failed** (`3 cli + 43 api + 86 core + 4 worker`).
- *Real local deployments (`scripts/verify/phase11b-real-deploy.py` against a fresh local Runway + Postgres 17 + Traefik v3.6 on local Docker, all app containers capped at 384MB/1 CPU):* static site live 6.19s; Node app live 4.15s; Dockerfile app live 5.96s; static + `api/hello` functions live 5.92s (`/` static + `/api/hello?x=1` JSON). Unchanged redeploy skipped the build and reused artifacts: static 2.32s (-62.5%), Dockerfile 2.08s (-65.1%, log `Unchanged inputs: reusing built image`), functions 3.91s (-34.2%, log `reusing functions image`). Changed static deploy then rollback restored the previous output. Failing build ended `failed` with exit code 7 and `P11B_FAIL_MARKER` in logs; mid-build cancel ended `canceled`, stopped the build container, and left no running container; build that printed `$P11B_SECRET` stored `[REDACTED]` with the secret absent from logs.
- *Hostile probes:* `runway.json` `output_directory: "../../.."` failed before publish (canonical `/app` check); a static output containing a symlink to `/etc/passwd` failed with `artifact contains a symlink escaping its directory`; a running build container had only its own `<id>.tar.gz` mounted at `/src/...`, was attached only to `runway_build_<deployment_id>` (not the team workspace network), and `fetch('http://docker-proxy:2375/version')` logged `BLOCKED TypeError`. Cancel stopped the build container (`docker ps` empty for the deployment label).
- *Job claim/lease proof (live Postgres):* 6 concurrent workers claimed 200 inserted jobs with `FOR UPDATE SKIP LOCKED` batches: `claimed=200 unique=200`; a fresh `running` lock was not requeued by the 60s stale reaper, a 61s-old lock was requeued; worker heartbeats refresh `locked_at` every 15s.
- *Release workflow:* KERN release logs showed `a release with the same tag name already exists: v1.2.4` / `v1.2.3` in `publish` (main-push and tag-push both target the same version); publish now runs `gh release view` then `gh release upload --clobber` or `gh release create`. GitHub release `v1.2.4` was queued 32h+ on `linux-arm64` because GitHub-hosted runners do not carry the KERN arm64 label; prepare now emits `include` matrices choosing `linux-arm64` on KERN (`KERN` env or `/kern`) and `ubuntu-24.04-arm` on GitHub; local prepare-script checks produced 4 binary + 2 image entries for both, and the version-mismatch guard exits 1 for a fake v9.9.9 tag. `npm/runway/package.json` and `homebrew/runway.rb` were synced to 1.2.4 with the published v1.2.4 asset digests; nothing was tagged, published, or rerun.
- *External dependencies:* live `GET /api/v1/admin/dependencies` reports `runner_images_remaining: 3` of 13, `self_sufficiency_pct: 100`, `fetch-image active alpine/git:latest@sha256:9715cfe1...`, `functions-base active runway-functions-base:0.25.10` (Node + esbuild baked in, built once per daemon), `docker-socket-proxy` pinned in both compose files. Ten runner slugs now use digest-pinned official images; `fetch_image` and `functions_base` are overridable in `runner-overrides.json` and documented in `docs/external-dependencies.md` and `docs/self-hosting.md`. Remaining 3 specialized PHP/Node composites are documented for mirroring.
- *Dashboard bundle audit (read-only; dashboard edits owned by `feat/lamp-identity`):* `dashboard/dist/assets` JS total **739.7 KB** (49 files), entry `index` **61.5 KB** (17.6 KB gzip), `vendor-react` **213.1 KB** (65.9 KB gzip) contains React + ReactDOM + scheduler only (no router, Sentry, qrcode, or animation library markers); floor documented, no dashboard files modified.
- *`deploy.rs` split:* build helpers/SWS config/image stages/functions shim/artifact transfer moved to `crates/worker/src/deploy/{commands,sws,images,shim,artifact}.rs`; `deploy.rs` 4,200+ -> **2,704 lines** (partial: `run_pipeline` release/route logic remains inline, so R-07 stays partial).
- *Not done / residual:* R-08 measured cold vs warm on the uploaded apps but not at 10x source size; R-09 skip-build covers static, Dockerfile and functions, while server-mode Node still builds inside its serve container; R-11/R-12/R-13 dashboard work and `Settings.tsx` split are deferred per orchestrator ownership of `dashboard/`; remaining 3 devpush composite runner images still need mirroring for a 100% ghcr-free install.

## Showcase - full-pages gallery, architecture panel and README

*Added 2026-12-26 on `feat/runway-showcase` (stacked on `feat/brand-restyle`).*

- [x] **S-01 Reproducible capture pipeline** - `scripts/showcase/capture.mjs` captures every dashboard route at 2x in dark and light, desktop 1440x900 and phone 390x844, using headless Chrome over DevTools with Node built-ins only. Exit: base URL, credentials, raw directory, Chrome binary and subset filters are configurable; the synthetic Northwind preview sites are drawn inline; every route captures with zero page errors and zero horizontal overflow.
- [x] **S-02 Studio composition** - `scripts/showcase/compose.mjs` and `styles.css` render eight `1600x960` to `1600x1020` logical boards at 2x as WebP using Runway's exact dashboard tokens, local Host Grotesk and JetBrains Mono fonts, and the 18.9-degree slanted runway dividers, plus `social-preview.png` at `1280x640` and refreshed `overview` and `deployment` pairs. Exit: all 16 dark and light panels, the social card and both refreshed pairs exist in `docs/assets/` with no external CDN calls.
- [x] **S-03 Seeded demo state** - sparse pages are populated through a harness work copy (not committed) with Northwind projects, Maya, Tom and Ines, example.com domains and hosts, managed storage, environment variables, redirects, HTTP cron, signed webhooks, scoped API keys, remote nodes, KERN credentials, audit entries, notifications, deployment metrics and deploy logs. Exit: every captured screen shows real state with no private emails, private IPs, internal hostnames or `tdvorak.dev` URLs.
- [x] **S-04 Architecture panel** - an inline-rendered SVG in Runway's exact visual language covers git, CLI and agent triggers, the single Rust binary with API, worker and CLI roles, Postgres state and `SKIP LOCKED` queue, Docker/BuildKit or remote nodes and the optional KERN executor, Traefik with Let's Encrypt or Cloudflare Tunnel, the deployed site, and the `/_runway/*` service plane for KV, blob and HTTP cron. Exit: both dark and light renders inspected for clipping, overlap and contrast.
- [x] **S-05 README gallery and docs** - `README.md` leads with the logo, hero picture and 20-second pitch, then a summary table and dark/light picture pairs for every panel, followed by Install, Capabilities, Architecture, External dependencies, CLI, Agents/MCP, Not included, Contributing and License. Exit: every relative markdown link and image path resolves, no badge walls, no emojis and no em dashes.
- [x] **S-06 Visual QA and dashboard gate** - every generated WebP and PNG opened and inspected; `tsc -b --noEmit`, `node --test tests/*.test.ts` (16 passed) and `vite build` clean; capture reported zero failures and zero overflow. Exit: no clipped text, empty state, error placeholder or unreadable light or dark contrast remains.
- [x] **S-07 Storage badge audit finding** - team storage rows in `active` state rendered the warning badge because the UI only treated `ready` as success. Exit: `Team.tsx` treats `active` as ready; typecheck and unit tests pass.
- [x] **S-08 Cleanup and delivery** - demo server stopped, `runway-brand-pg` stopped and verified with `docker ps`, Chrome profiles and raw captures removed from `~/.cache/runway-showcase-work/`. Exit: stacked PR against `feat/brand-restyle` is green with the full checklist above satisfied; no merge, tag, release or deploy performed.

**Showcase verification evidence (2026-12-26, `feat/runway-showcase`):**

- *Captures:* 49 desktop and 48 phone routes per theme (196 raw PNGs) captured in dark and light; capture reported zero failures and zero horizontal overflow.
- *Assets in `docs/assets/`:* eight dark and light panel pairs at `3200x1960` to `3200x2040` (WebP, 207 KB to 305 KB each), `social-preview.png` at `1280x640` (57 KB), and refreshed `overview` and `deployment` dark and light pairs at `2720x1700` (128 KB to 144 KB each).
- *Dashboard gate:* `tsc -b --noEmit` clean, `node --test tests/*.test.ts` 16 passed, `vite build` built in 1.3s.
- *Links and hygiene:* README and docs relative link and image check found zero missing files; `git diff --check` clean; no secrets, private IPs or personal paths in the committed showcase scripts.
- *Cleanup:* demo server PID stopped, `runway-brand-pg` stopped, raw captures and work cache removed after assets verified.


## Phase 2 - Complete CLI, MCP, OpenAPI and scope hardening

*Added 2026-12-26 on `feat/phase2-cli-mcp` (stacked on `feat/runway-showcase`, PR #164). Exit criteria are enforced by tests unless noted.*

- [x] **P2-01 ETag Vary and scoped key cache isolation** - private ETag responses vary on `Cookie, Authorization`; cache keys include user, key id, project scope and scopes; project/deployment/notification queries scope to the key's project. Exit: DB-backed regression test proves a project-A key cannot read session-cached project-B rows and read-only keys cannot write.
- [x] **P2-02 OpenAPI and CI-enforced coverage map** - checked-in `docs/openapi.json` and `docs/api-coverage.md` generated from `crates/api/src/api_surface.json`; every route in `crates/api/src/lib.rs` maps to CLI, MCP or a deliberate exclusion. Exit: `api_surface_matches_router` and `api_surface_docs_are_fresh` fail on any new unmapped or drifted operation (208/208 decision coverage).
- [x] **P2-03 Complete `<noun> <verb>` CLI** - project/deployment/team/key/hook/webhook/redirect/storage/notification/git/admin/mcp/profile nouns plus existing shortcut verbs; `--json`, stable exit codes, multi-server profiles, `--token-stdin`/environment tokens (never arguments), shell completions, `doctor`, `--yes` confirmations, previews/dry-run, streaming logs/deploy/watch. Exit: CLI E2E deploys, watches and rolls back; safety/tenancy checks covered through CLI.
- [x] **P2-04 Task-shaped MCP on stdio and Streamable HTTP** - 31 tools grouped by job with schemas/enums/examples and annotations; 41 Phase 1 names remain callable aliases; `runway mcp serve` bridges stdio to `/api/mcp`; resources for docs/manifests/logs, 3 workflow prompts, cursor pagination, UI links and bounded truncation. Exit: both transports drive a real deploy/watch/rollback job; tool count and serialized tool-list size measured before/after.
- [x] **P2-05 MCP/CLI safety, tenancy and audit** - new keys default to `["read"]`; writes opt-in; same scope/project checks as REST; risky actions return previews until `confirm: true`/`--yes`; untrusted text marked; secrets never returned; `mcp.write`/`agent.write` audit rows carry key id and name. Exit: tests prove read-only keys cannot write, project keys cannot cross projects, users/teams cannot cross teams via CLI, stdio MCP and HTTP MCP.
- [x] **P2-06 Connect UI** - `/connect` creates read-only-default scoped keys, copies configs for Claude Code/Codex/Cursor/OpenCode/VS Code and shows `last_connected_at` per agent key. Exit: visually verified at 1440/390 in dark and light with zero overflow; config builder unit tests pass.
- [x] **P2-07 Docs and discovery** - generated `docs/cli.md`, `docs/mcp.md`, `llms.txt`, updated `docs/agents.md`, `docs/README.md`, checked-in OpenAPI/coverage included in `/docs.json` and `/llms-full.txt`, README CLI/Agents links updated while preserving the PR #164 showcase gallery. Exit: embedded docs tests pass and links resolve.
- [x] **P2-08 Preview iframe hardening (review item from #162)** - SiteThumb and LivePreview share `lib/preview.ts` for malformed probes, same-host, mixed content and script-dependent sites; untrusted frames use least-privilege sandbox without combining allow-scripts and allow-same-origin; script-dependent sites get an Open site fallback. Exit: unit tests cover each case and source check forbids dangerous sandbox flags; verified on local previews.
- [x] **P2-09 Real E2E and cleanup** - automated test starts a scratch Postgres database and real `runway serve`, completes deploy/watch/rollback via CLI, stdio MCP and HTTP MCP, proves safety cases on all three, cleans up containers/networks/temp files. Exit: `cargo test -p runway --test e2e` passes locally and in CI; no live config or shared Postgres database touched.


**Phase 2 verification evidence (2026-12-26, `feat/phase2-cli-mcp` @ `8a7e54e` plus clippy/cleanup fixes):**

- *Gates:* `cargo fmt --all -- --check` clean; `cargo clippy --workspace --all-targets -- -D warnings` clean; `RUNWAY_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:18432/postgres cargo test --workspace`: **147 passed, 0 failed** (4 CLI + 1 E2E + 50 api lib + agent_surface 1 + hardening 1 + 86 core + 4 worker); dashboard `node --test tests/*.test.ts` **23 passed** and `pnpm build` clean.
- *ETag/scope hardening:* DB-backed regression `scoped_key_cannot_read_session_cached_other_project_data` passes: session-populated project list/deployments/notifications with project A+B cannot be served to a project-A scoped key; key receives only A and different ETag; direct B access, PATCH and deploy are 403; `Vary: Cookie, Authorization` asserted.
- *Coverage/OpenAPI:* 208 HTTP operations from `crates/api/src/lib.rs` map 208/208 decisions (100%): 134 CLI commands (100% of 134 non-excluded), 92 MCP tools (68.7% of non-excluded; remaining are credential/admin surfaces on CLI or deliberate exclusions), 74 deliberate exclusions. Before this branch OpenAPI documented 88 operations (42.3% of 208). Checked-in `docs/openapi.json` and `docs/api-coverage.md` match generated output and fail on drift; a new unmapped route fails `api_surface_matches_router`.
- *MCP surface metrics:* before 41 tools, serialized `tools/list` 15,744 bytes (approx 3,936 tokens at 4 chars/token); after 31 task-shaped tools plus hidden callable aliases, 23,840 bytes (approx 5,960 tokens). Richer schemas/enums/examples account for the size increase; tool count dropped 10 and Phase 1 names resolve in tests.
- *Real E2E (`cargo test -p runway --test e2e -- --nocapture`, fresh scratch database on scratch Postgres, real `runway serve`, local Docker):* CLI `deploy 2ec89f26 -> watch -> deploy 6d7f05c1 -> rollback -> 2ec89f26`; stdio MCP (`runway mcp serve`) `deploy 06759046 -> watch -> deploy d1dbf9e5 -> rollback -> 06759046`; Streamable HTTP MCP (`POST /api/mcp`) `deploy fba455ea -> watch -> deploy 8dfd2538 -> rollback -> fba455ea`. Read-only, project-scoped and cross-team denials asserted through CLI, stdio MCP and HTTP MCP. Cleanup removes only containers/networks by full deployment/team labels, disconnects nothing, reports failures, removes scratch DB/files; fixture sets `RUNWAY_DISABLE_EDGE_RECONCILE=true` so it never attaches shared Traefik.
- *Connect UI visual QA:* seeded local server, real form creating `visual-test` (default read-only; config contains the minted token); screenshots at 1440x900 and 390x844 in light/dark; horizontal overflow 0, text contrast script found 0 elements below 4.5:1; screenshots and scratch DB removed after inspection (screenshots kept only under `~/.cache/runway-phase2-work` during review, then deleted).
- *Preview hardening:* `dashboard/src/lib/preview.ts` tested for malformed/probe fallbacks, same-host, mixed content, script-dependent fallback and least-privilege sandbox (`""`); source regression forbids `allow-scripts`/`allow-same-origin` and `sandbox="allow..."` in SiteThumb/LivePreview.
- *CI fixture:* rust job starts a per-run `postgres:17-alpine` container capped at 768 MB on a loopback-only ephemeral port, exports `RUNWAY_TEST_DATABASE_URL` via `GITHUB_ENV`, and removes the container with `if: always()`. No fixed host port or shared self-hosted database.


## Phase 3 review corrections (PR #165)

*Added 2026-12-26 from the independent read-only Phase 3 review of `33291d84`; every item is implemented on `feat/phase2-cli-mcp` with a regression test.*

- [x] **P3-01 Cron scope blocker** - `manage_cron` requires the `manage` scope for every non-list action, and `create`/`enable`/`disable`/`delete` all return a preview unless `confirm: true`. Exit: read-only key receives 403 for both enable and disable (preview and confirmed), manage key executes; preview performs no write.
- [x] **P3-02 MCP body limit** - `/api/mcp` raises `DefaultBodyLimit` to 768 MiB for base64 source uploads while retaining the 512 MiB decoded cap; an explicit early guard rejects declared oversize bodies with 413. Exit: over-2 MB deploy payload reaches preview; oversize request rejected; decode helper unit-tested.
- [x] **P3-03 Script-dependent preview call sites** - preview probe responses include the deployment preset; `SiteThumb`, `useSite`, `LivePreview`, overview production card, `ProjectCard` and `CompareStage` all derive script dependence from preset/probe metadata and show the explicit Open site fallback. Exit: helper and call-site regression tests pass.
- [x] **P3-04 SiteThumb error state** - skeleton shows only while a probe is pending, not after a failed probe (`error` included). Exit: pure state helper and source regression test pass.
- [x] **P3-05 Domain/cron confirm contract** - all domain and cron mutations preview without `confirm: true` and execute with it; catalog descriptions updated. Exit: DB-backed tests cover preview vs execute for add/verify/assign_cloudflare/delete and create/enable/disable/delete.
- [x] **P3-06 Team webhook delete target** - `runway webhook delete --team <team-id> <webhook-id>` removes the owner from positional args before reading the webhook id. Exit: real CLI E2E creates and deletes a team webhook against the scratch server.
- [x] **P3-07 Destructive shortcut confirmations** - top-level `cancel`, `skip`, `redeploy`, `deployment redeploy`, and `nodes token rm` accept `--yes` and refuse when piped without it. Exit: parse and isolated CLI refusal tests pass; docs updated.
- [x] **P3-08 Edge reconcile job boundary** - `reconcile_edge_network` early-returns when `RUNWAY_DISABLE_EDGE_RECONCILE` is set, so queued jobs cannot attach shared Traefik. Exit: job dispatch test uses a closed lazy DB/Docker fixture and passes only because the guard returns first.
- [x] **P3-09 Audit preview false writes** - `mcp.write` audit rows depend on confirmed execution, not tool name alone. Exit: tests prove domain/cron/redirect/webhook previews add no audit row and confirmed mutations do.
- [x] **P3-10 MCP install output** - `--json` emits one JSON report with no text preamble/footer; text mode prints a concise line diff; `--dry-run` previews without writing. Exit: isolated CLI tests cover JSON, text diff and dry-run.
- [x] **P3-11 MCP serve initialize failures** - non-2xx initialize responses become JSON-RPC error objects; session/protocol are stored only on a successful result. Exit: mock-server stdio test verifies error output and absence of session/protocol headers on the next request.
- [x] **P3-12 Non-interactive deploy docs** - stale `runway deploy --follow` examples now use `runway deploy --yes --follow`; docs, the verify skill and the generated `.runway/AGENTS.md` template cover new `--yes` and `mcp install` flags, with a link-template regression test.

**Phase 3 local verification evidence (2026-12-26):** `cargo fmt --all -- --check` clean; `cargo clippy --workspace --all-targets -- -D warnings` clean; `RUNWAY_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:18432/postgres cargo test --workspace`: **155 passed, 0 failed** (5 CLI unit + 1 E2E including team webhook delete + 5 Phase 3 CLI + 51 API lib + 1 agent_surface + 1 hardening + 86 core + 5 worker). Dashboard `node --test tests/*.test.ts`: **25 passed**; `pnpm build` clean. Scratch Postgres 18 ran on loopback 18432 under `~/.cache/runway-phase2-work` and was removed after the run; E2E cleanup verified only label-matched resources; no live deployment, merge, tag or release.


## Final visual QA corrections (PR #165)

*Added 2026-12-26 from the independent 98-screenshot visual/axe pass at `f411fe67`; every item has a source or helper regression in `dashboard/tests/visual-fixes.test.ts` or Rust tests.*

- [x] **VQ-01 OG preview image CSP** - dashboard CSP `img-src` permits bounded `https:`/`http:` sources (plus `self`/`data`) so the fallback OG card renders; image URLs stay `parseHttpUrl`-validated with `referrerPolicy="no-referrer"`. Exit: CSP unit test and dashboard source test pass; browser console has no CSP image errors.
- [x] **VQ-02 Deployment detail definition list** - the details `<dl>` closes before the Public details block so it only contains `dt`/`dd` groups. Exit: structural regression test and axe clean on deployment detail.
- [x] **VQ-03 Single primary action on empty overview** - the header DeployButton is hidden when the overview is empty, leaving the empty card's Upload folder as the only orange primary action. Exit: source test and 1440/390 capture show one primary.
- [x] **VQ-04 SiteThumb slant padding** - `siteThumbPad` derives left clearance from the split slant run plus scaled page gutter; overview and ProjectCard pass `slantHeight` and SiteThumb measures its own width. Exit: geometry helper test and top-left site header clears the edge in desktop capture.
- [x] **VQ-05 Popover accessible names** - `Popover` accepts a `triggerLabel`; Account and Switch project labels include the visible user/project name. Exit: source regression and axe clean.
- [x] **VQ-06 StageTrack button names** - `stageAriaLabel` appends the visible stage label and duration to each button's accessible name. Exit: helper test and axe clean on deployment detail.
- [x] **VQ-07 Connect config <pre> keyboard access** - config preview is focusable (`tabIndex=0`), labelled as a region, and shows a visible focus ring. Exit: source regression, keyboard tab reachability and axe clean at 390.
- [x] **VQ-08 SiteThumb fallback reason** - fallback displays the blocking reason plus status/content-type metadata and the Open site link instead of only `200 text/html`. Exit: `siteThumbFallback` unit test and blocked overview capture.
- [x] **VQ-09 Settings job error contrast** - failed job text uses full `text-stop` instead of `text-stop/80`. Exit: contrast token test and axe clean at light Settings.
- [x] **VQ-10 Docker unavailable state** - `/api/v1/admin/system` returns a structured 200 `available: false` payload when Docker is unreachable; rail card and Settings show friendly copy and Retry without raw 500 console noise. Exit: Rust payload test, source regression, and console clean.
- [x] **VQ-11 Legacy naming** - dependencies summary key/copy renamed from devpush runners to `runner_images_remaining`/runner images in API, dashboard and CLI; retired Mira removed from CI checks copy. Exit: Rust copy test and dashboard source regression.
- [x] **VQ-12 Full job failure text at 390** - failed job error renders in full with wrapping and full contrast instead of a 120-character hover-only truncation. Exit: source regression and 390 Settings capture readable.

**Final visual QA verification evidence (2026-12-26):** `cargo fmt --all -- --check` clean; `cargo clippy --workspace --all-targets -- -D warnings` clean; `RUNWAY_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:18437/postgres cargo test --workspace`: **158 passed, 0 failed** (5 CLI unit, 1 CLI E2E, 5 Phase 3 CLI, 54 API lib, 1 agent surface, 1 hardening, 86 core, 5 worker; 3 new Rust regressions pass); `cargo build --bin runway` clean. Dashboard `node --test tests/*.test.ts`: **35 passed** (10 new regressions in `dashboard/tests/visual-fixes.test.ts`); `pnpm build` clean. Targeted visual/axe re-run used the real `runway` binary, built dashboard, disposable Postgres 18 on loopback, synthetic host fixture (`storefront.localhost`, `docs-deny.localhost` with `X-Frame-Options: DENY` and absolute OG image) and an unreachable Docker socket: 8 affected states x 1440x900/390x844 x light/dark = **32/32 states**, **0 serious/critical axe violations** (all axe rules 0), **0 horizontal scroll**, **0 CSP image errors**, **0 admin/system 5xx** (all 200 structured `available:false`), and **0 non-font console/page errors**. New evidence: 38 `vq-*` screenshots plus `report-visual-fixes.json` under `~/.cache/runway-visual-final/` (existing 98 screenshots and reports preserved). Measured: empty overview has 1 `Upload folder` primary action in all four variants; live SiteThumb desktop pad 163px vs 149.29px slant run with 41.64px header clearance (mobile stacked layout uses no slant); blocked fallback reads `Blocked by X-Frame-Options: DENY`, `200 text/html`, Open site; OG image loads 1200x630 with `referrerPolicy=no-referrer`; `flight-manifest` sits outside `<dl>`; StageTrack content names read `Show Queued logs: Queue11s` … `Show Ready logs: Ready`; Connect config `<pre>` is `tabIndex=0` focused with ring (mobile `scrollWidth 376` over `clientWidth 318`); failed job error shows all 203 characters wrapped at 390px; dependencies render `runner images remaining: 3/13` and CI checks list without Mira; Account/Switch desktop buttons expose `Account menu: Visual Admin` and `Switch project: Empty upload` by role name.

## Phase 12 - Settings control plane: UI, CLI, MCP and ENV projection

Status: planned (2026-12-27). Contract: [settings contract](docs/settings-contract.md).
Goal: every non-bootstrap Runway setting is controllable from Settings, CLI,
and MCP; persisted settings override ENV and sync the managed `/opt/runway/.env`.
Bootstrap values remain ENV-only.

- [ ] **P12-01 Settings registry and effective resolver** - Add one typed
  registry for every non-bootstrap field in `crates/core/src/config.rs`
  (`Settings::from_env`) including GitHub/OAuth/OIDC/SMTP/Cloudflare/KERN
  credentials, quotas, retention, deploy timeouts, and Sentry. Declare key,
  type, default, ENV variable, scope, secret flag, validation, hot/restart and
  bootstrap-only flags. Refactor `Settings::from_env` to resolve persisted
  override > ENV > default and cache effective values with invalidation.
  Exit: registry parity tests map every `RUNWAY_*`/provider env key once;
  precedence, secret sealing, hot/restart and bootstrap-refusal tests pass.
- [ ] **P12-02 Database overrides and migration** - Add migration
  migration 0034 (`instance_settings`) (encrypted secret value via existing crypto,
  non-secret value, revision, updated_by, timestamps), store layer and audit
  entries. Keep existing database GitHub App rows authoritative over ENV rows.
  Exit: migration up/down, store round-trip, concurrent write and restart tests
  pass; no secret appears in plaintext DB/logs.
- [ ] **P12-03 Settings API and atomic ENV writeback** - Add schema/effective
  GET, PATCH, reset/unset and sync routes (owner/admin RBAC, write scopes,
  CSRF/origin, dry-run preview, audit redaction). Implement `RUNWAY_ENV_FILE`
  atomic writeback (default `/opt/runway/.env`): lock, mode 0600, fsync/rename,
  bounded backups, symlink refusal, comment/order preservation, drift detection
  and explicit `env_sync` status. Add every route to `crates/api/src/api_surface.json` and
  OpenAPI/coverage docs. Exit: API tests cover writeback/drift/read-only/symlink/
  concurrency and route parity is green.
- [ ] **P12-04 Settings UI, CLI, and MCP parity** - Add schema-driven Runtime
  sections in `dashboard/src/pages/Settings.tsx` with source badges, secret
  write-only fields, reset/preview/sync and restart markers. Add
  `runway settings list|get|set|unset|sync|diff|schema` in
  `crates/cli/src/nouns.rs` and MCP read/preview/confirm tools in
  `crates/api/src/routes/mcp.rs` + `crates/api/src/routes/mcp_catalog.rs` with schema resource.
  Exit: dashboard tests/build and CLI/MCP tests pass; read-only tokens cannot
  write; UI/CLI/MCP audit parity verified.
- [ ] **P12-05 End-to-end proof and docs** - Add a fresh-install E2E starting
  with bootstrap ENV only, configuring OIDC/GitHub/SMTP/Cloudflare/KERN/limits
  via UI, CLI, and MCP, verifying ENV writeback, restart persistence, drift
  repair, unset fallback, and secret redaction. Update self-hosting/CLI/MCP/
  integration docs and leave only bootstrap/topology env in runbooks. Exit:
  `cargo test --workspace`, dashboard tests/build, contract acceptance matrix
  and docs freshness pass.
