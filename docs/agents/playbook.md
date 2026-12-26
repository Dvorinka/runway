# Agent Continuation Playbook

Self-contained execution guide for finishing the remaining items in
[ROADMAP.md](../../ROADMAP.md). Read this file, `AGENTS.md`,
`DESIGN.md`, and `CONTEXT.md` before changing any code.

## Current state (2026-12-24)

- Workspace crates: `crates/core` (`runway-core`), `crates/api`
  (`runway-api`), `crates/worker` (`runway-worker`), `crates/cli`
  (binary package name `runway`).
- Dashboard: `dashboard/` (React 19, Vite, Tailwind v4, Lamp design
  system in `dashboard/DESIGN.md`).
- Migrations applied: `0001` through `0033_mcp_connections.sql`.
  **Next migration number: `0034`.** Never edit an existing migration.
- Framework presets: **25** (`crates/core/src/presets.rs`).
- MCP tools: **31** task-shaped tools in `crates/api/src/routes/mcp_catalog.rs`; legacy names resolve as one-release aliases in `crates/api/src/routes/mcp.rs`.
- Shipped beyond original Phase 8:
  - Phase 9: HTTP cron (`cron_job.kind='http'`), project-scoped `ak_`
    API keys (`api_key.project_id` + `api_key.scopes`).
  - Phase 10: `/_runway/*` service plane, `rk_`/`rkp_` tokens, KV store,
    blob storage, REST/CLI/MCP/Dashboard management surface.
  - Runtime truth: shared upload tarball protection, restart-skip
    markers, restart-loop detection, upload redeploy framework
    redetection, `api_key.last_used_at` write throttling.
  - Universal live previews: Traefik `preview-frame` sibling routers +
    `GET /api/v1/deployments/{id}/preview` + fallback card.
  - Runway site toolbar v2: same-origin `/_runway/toolbar/*` Shadow DOM
    overlay with cross-domain auth handoff, live container stats, page
    vitals, analytics, speed insights, logs, redeploy, rollback, and
    reconcile.

## DESIGN.md bets cheat sheet

Name every bet a PR touches in the PR body:

1. **Single binary** - API, workers, CLI in `runway`; Postgres is the only queue.
2. **Port, don't redesign** - mirror `~/Desktop/PROG+HTML/devpush` unless argued.
3. **Frontend-first product** - static/SSR ergonomics win ties.
4. **Evidence over claims** - report observed runtime state, never guesses.
5. **One contract, three surfaces** - REST + CLI + MCP ship together.
6. **Owned edge, boring internals** - Traefik atomic file writes; CF optional.
7. **Companion to Ployz** - shared terms in `CONTEXT.md` and UI discipline.
8. **Managed services ride the deployment's own origin** - `/_runway/*` (`docs/service-plane.md`).

## Hard rules and verified pitfalls

1. **No emojis anywhere** (code, UI, docs, commits, PRs). Use `-` instead of em dashes in prose.
2. **Commit trailer required:** `Authored By: TDvorak <info@tdvorak.dev>`.
3. **Smallest complete diff (`ponytail`):** no speculative wrappers, no new top-level deps without checking workspace `Cargo.toml`.
4. **Traefik rule priorities:** `router-assets-*` carries a long `PathRegexp` rule. Always set explicit higher priority on `/_runway/*` and query-gated routers so asset rules never shadow them:
   - `/_runway/toolbar`: `priority: 250`
   - `/_runway/` and `/_runway-rum`: `priority: 240`
   - `?_runway_preview=<token>`: `priority: 200`
   - Default immutable container router: `priority: 10`
5. **Traefik atomic writes:** always go through `runway_core::traefik::write_atomic` (temp + rename). Never emit empty `routers`/`middlewares`/`services` sections (Traefik v3 rejects them).
6. **Local `/tmp` space:** if `/tmp` is small tmpfs, set `CARGO_TARGET_DIR` and `TMPDIR` on disk before `cargo build`/`cargo test`.
7. **Docker socket:** use Linux `/var/run/docker.sock` (or compose) for real deploy verification; Docker Desktop bridge IPs are not routable from host `runway serve`.
8. **Flaky test:** `node_tls::bollard_ssl_handshake_with_real_certs` can fail under parallel compile load; re-run it solo before blaming a change.
9. **Cookies and cross-domain sites:** dashboard session cookie is `SameSite=Lax`. Never expect it on third-party custom domains; use the `runway:toolbar-code` -> `__runway_tb` handoff pattern in `crates/api/src/routes/toolbar.rs`.
10. **Security scans:** CI runs `osv-scanner` with `osv-scanner.toml`. New RustSec advisories can fail unrelated PRs until patched or explicitly tracked.
11. **Cargo package name:** the CLI binary crate is `-p runway`, not `runway-cli`.

## Standard task execution loop

Run this loop for every Task Card below:

1. Branch from up-to-date `main`: `git checkout -b feat/<slug>`.
2. Read every file listed under **Read first** before editing.
3. Implement in order: migration (if needed) -> `crates/core` -> `crates/worker` (if needed) -> `crates/api` (REST + OpenAPI + MCP) -> `crates/cli` -> `dashboard/`.
4. Run gates:
   ```sh
   cargo fmt --all
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   cd dashboard && pnpm build && node --test tests/*.test.ts
   ```
5. Verify behavior live on a real local instance (API curl + container if edge/deploy touched; headless browser if UI touched).
6. Update `ROADMAP.md` (`[x]` on finished item), `docs/user/README.md`, and `docs/agents.md` (if CLI/REST/MCP changed) in the same commit/PR.
7. Open PR naming the `DESIGN.md` bets touched and the exact commands run.

---

## Task cards (execute in order)

### T-01: Edge metadata headers (`X-Runway-*`)

- **Goal:** Inject `X-Runway-Deployment-Id`, `X-Runway-Project-Id`, `X-Runway-Environment`, `X-Runway-Commit-Sha`, `X-Runway-Deployment-Url`, and `X-Runway-Instance` as request headers on every deployment router, overwriting any client-supplied values.
- **Bets:** Bet 6 (owned edge).
- **Read first:** `crates/core/src/traefik.rs`, `crates/worker/src/deploy.rs` (labels section around line 540).
- **Edit:**
  - `crates/core/src/traefik.rs`: add a per-deployment headers middleware `meta-<deployment_id>` using `headers.customRequestHeaders` for every alias/domain/preview router referencing `deployment-<id>`. Query `d.environment_id, d.commit_sha` in the alias query. Set `X-Runway-Instance` to `settings.app_hostname`.
  - `crates/worker/src/deploy.rs`: emit equivalent `traefik.http.middlewares.meta-{id}.headers.customrequestheaders.*` labels on the immutable container router.
  - Add unit test in `crates/core/src/traefik.rs` checking all six headers are emitted and attached to deployment routers (not to `router-rum-*`, `router-svc-*`, or `router-toolbar-*`).
- **Verify:** Deploy a small echo container in local QA, send a request with spoofed `X-Runway-Project-Id: evil`, assert the app receives the real project id, deployment id, environment, commit sha, deployment URL, and instance hostname.
- **Done when:** Unit test passes, live echo check confirms overwrite, `ROADMAP.md` Phase 9 item marked `[x]`.

### T-02: Source pull for upload deploys

- **Goal:** Allow authorized project readers to download the retained source tarball of an upload deployment (`GET /api/v1/deployments/{id}/source`, `runway source pull <deployment-id>`).
- **Bets:** Bet 5 (one contract, three surfaces - MCP returns metadata/download path or base64 cap note).
- **Read first:** `crates/api/src/routes/deployments.rs` (`upload`, `redeploy_dep`, `files`), `crates/api/src/lib.rs`, `crates/cli/src/commands.rs`, `crates/cli/src/main.rs`.
- **Edit:**
  - `crates/api/src/routes/deployments.rs`: add `pub async fn source(...)` requiring `accessible_deployment` (read RBAC). Validate `config.source_archive` characters (`is_ascii_alphanumeric() || '.' | '-'`, no path traversal). Audit-log `deployment.source_pull` with `user_id`, `team_id`, `project_id`, `resource_id`. Stream file with `Content-Type: application/gzip`, `Content-Disposition: attachment; filename="<dep_id>.tar.gz"`, `X-Content-Type-Options: nosniff`. Return `404` when absent.
  - `crates/api/src/lib.rs`: register `GET /api/v1/deployments/{id}/source`.
  - `crates/api/src/auth.rs`: confirm `GET /api/v1/deployments/{id}/source` maps to `"read"` scope (already covered by `("deployments", _) if read => "read"`, add test).
  - `crates/cli/src/commands.rs` + `main.rs`: add `runway source pull <deployment-id> [--out <file>]` (default `<id>.tar.gz`).
  - `crates/api/src/routes/api.rs`: add path to OpenAPI JSON.
- **Verify:** Upload-deploy a test folder, pull tarball with `runway source pull <id> --out /tmp/pulled.tgz`, run `tar -tzf /tmp/pulled.tgz`, verify audit log row exists and unauthorized user gets `404`/`403`.
- **Done when:** REST + CLI + audit + OpenAPI + test pass, `ROADMAP.md` marked `[x]`.

### T-03: Per-deployment manifest, usage counters, and `public_inspect`

- **Goal:** Add `GET /api/v1/deployments/{id}/manifest` (metadata + env key names only, never values), `runway inspect --usage`, and opt-in `deployment.public_inspect` boolean.
- **Bets:** Bet 4 (evidence over claims), Bet 5 (one contract, three surfaces).
- **Read first:** `migrations/0029_scoped_api_keys.sql`, `crates/core/src/models.rs`, `crates/api/src/routes/deployments.rs`, `crates/cli/src/commands.rs`, `crates/api/src/routes/mcp.rs`.
- **Migration:** `migrations/0030_deployment_public_inspect.sql`:
  ```sql
  ALTER TABLE deployment ADD COLUMN IF NOT EXISTS public_inspect BOOLEAN NOT NULL DEFAULT false;
  ```
- **Edit:**
  - `crates/core/src/models.rs`: add `pub public_inspect: bool` to `Deployment`.
  - `crates/api/src/routes/deployments.rs`:
    - `manifest`: allow unauthenticated access ONLY if `dep.public_inspect == true`; otherwise require `accessible_deployment`. Return `{ id, project_id, environment_id, branch, commit_sha, preset, runtime, status, computed_status, conclusion, aliases, env_keys, usage: { build_seconds, artifact_bytes, log_bytes }, created_at, concluded_at }`. Never return env values or secrets.
    - Add `PATCH /api/v1/deployments/{id}` (or flag on `projects.rs` config) to toggle `public_inspect` (writer RBAC).
  - `crates/api/src/lib.rs`: register `GET /api/v1/deployments/{id}/manifest`.
  - `crates/api/src/routes/mcp.rs`: include manifest fields or add `get_deployment_manifest`.
  - `crates/cli/src/commands.rs`: add `--usage` flag to `runway inspect <id>`.
- **Verify:** Apply migration `0030` locally, test unauthenticated `401`/`404` when `public_inspect=false`, `200` without env values when `public_inspect=true`, and `runway inspect <id> --usage --json`.
- **Done when:** Migration + REST + CLI + MCP + OpenAPI + tests pass, `ROADMAP.md` marked `[x]`.

### T-04: Destructive-change confirmation (`409 requires_confirmation`)

- **Goal:** Return `409` with `{ error, code: "requires_confirmation", affected: [...] }` when deleting resources that have live dependents unless confirmation is provided.
- **Bets:** Bet 4, Bet 5.
- **Read first:** `crates/api/src/error.rs`, `crates/api/src/routes/projects.rs` (`delete`, `delete_domain`), `crates/api/src/routes/storage.rs` (`delete`), `crates/cli/src/commands.rs`.
- **Edit:**
  - Scope cleanly to: deleting a project with active deployments, deleting a domain with an active alias/route, deleting a storage row with linked projects.
  - Accept `?confirm=true` (or JSON body confirmation) for explicit acknowledgement; keep existing project name-confirm requirement intact.
  - Return structured `409` with `code: "requires_confirmation"` and `affected: [{ kind, id, label }]`.
  - Update CLI destructive commands to display `affected` before prompting or requiring `--yes`.
  - Update dashboard delete modals/inline confirms to pass confirmation explicitly.
- **Verify:** Curl delete without confirmation -> `409` with `affected`; retry with confirmation -> succeeds. Verify CLI prints `affected` list.
- **Done when:** REST + CLI + dashboard callers handle `409`, unit/integration tests pass, `ROADMAP.md` marked `[x]`.

### T-05: Opt-in instance quotas (`INSTANCE_*`) and structured `429`

- **Goal:** Support admin-configured optional quotas: `INSTANCE_MAX_DEPLOYS_PER_DAY_PER_TEAM`, `INSTANCE_MAX_CONCURRENT_BUILDS`, `INSTANCE_BANDWIDTH_CAP_BYTES`. Return `429` with `{ code: "quota_exceeded", bucket, current, limit, resetAt, retryAfterSeconds, suggestion }`.
- **Bets:** Bet 4, Bet 5.
- **Read first:** `crates/core/src/config.rs`, `crates/api/src/routes/deployments.rs` (`create`, `upload`, `trigger_deployment`), `crates/api/src/routes/services.rs` (reference envelope).
- **Edit:**
  - `crates/core/src/config.rs`: parse optional `INSTANCE_*` env vars (default `None` = unlimited).
  - Add small helper `crates/core/src/quota.rs` (or in `deploy.rs`) checking active build count, team deploys in rolling/UTC day, and team bandwidth from `deployment_metric`.
  - Enforce in `trigger_deployment`, `upload`, and `redeploy_dep`. Emit `Retry-After` header matching `retryAfterSeconds`.
  - Document env vars in `docs/self-hosting.md` and `.env.example`.
- **Verify:** Start local QA with `INSTANCE_MAX_DEPLOYS_PER_DAY_PER_TEAM=1`, deploy twice, assert second returns `429` with exact JSON shape and `Retry-After` header. Confirm unset env allows unlimited deploys.
- **Done when:** Tests + live QA check pass, `ROADMAP.md` marked `[x]`.

### T-06: Agent-docs parity (`docs.json`, `llms-full.txt`, `docs/limits.md`, `.runway/AGENTS.md`, `vercel.json` guide)

- **Goal:** Give external agents complete machine-readable docs and per-project instructions on `runway link`.
- **Bets:** Bet 5.
- **Read first:** `crates/api/src/routes/api.rs` (`llms.txt`), `crates/cli/src/commands.rs` (`link`), `docs/runway-json.md`.
- **Edit:**
  - Create `docs/limits.md` listing real defaults from code (upload size, avatar 2 MiB, KV 64 KiB / 10k keys / 64 MiB, blob 1 GiB, log retention, preview TTL, auth throttles).
  - Create `docs/vercel-migration.md` covering `vercel.json` import mapping, edge cases, and a copy-paste migration prompt.
  - Serve `/docs.json` (page index + heading anchors) and `/llms-full.txt` alongside `/llms.txt` in `crates/api/src/routes/api.rs` + `crates/api/src/lib.rs`.
  - Update `runway link` in `crates/cli/src/commands.rs` to write `.runway/AGENTS.md` (with project id, deploy/inspect/logs/rollback/service commands; skip overwriting if already present unless `--force`).
- **Verify:** `curl -s http://127.0.0.1:8000/docs.json | jq .`, `curl -s http://127.0.0.1:8000/llms-full.txt | head`, run `runway link` in a temp dir and inspect `.runway/AGENTS.md`.
- **Done when:** Endpoints + CLI + docs verified, `ROADMAP.md` marked `[x]`.

### T-07: WebMCP recipe (docs only)

- **Goal:** Document how app authors expose `api/` handlers as WebMCP browser-agent tools.
- **Bets:** Bet 5 (zero platform code).
- **Edit:** Create `docs/webmcp.md` and link it from `docs/README.md` and `docs/agents.md`.
- **Verify:** Review markdown links and code snippets for accuracy against Runway's `api/` handler contract in `docs/agents.md`.
- **Done when:** `docs/webmcp.md` committed and `ROADMAP.md` marked `[x]`.

### T-08: `runway-kit` zero-dependency TypeScript SDK

- **Goal:** Optional lightweight npm package wrapping `/_runway/config`, `/_runway/kv/*`, and `/_runway/blob/*` with full TS types.
- **Bets:** Bet 8 (`docs/service-plane.md`).
- **Read first:** `docs/service-plane.md`, `crates/api/src/routes/service.rs`, `npm/runway/package.json`.
- **Edit:**
  - Add `packages/runway-kit/` (ESM + `.d.ts`, zero runtime dependencies, uses native `fetch`).
  - Export `createRunwayClient({ baseUrl?, token? })` with `kv.{get,put,del,list}` and `blob.{upload,url,del}`.
  - Add Node unit test mocking `fetch` covering auth headers, `public/` vs `private/`, and `{ error: { code, message } }` error throwing.
- **Verify:** Build and run `node --test` against mocked fetch and optionally live local QA `/_runway/*`.
- **Done when:** Package builds cleanly, tests pass, `ROADMAP.md` Phase 10 SDK item marked `[x]`.

### T-09: KERN executor Level 2 (per-team tokens + server/Dockerfile builds)

- **Goal:** Extend `build_executor: "kern"` beyond static builds and instance-level PAT.
- **Bets:** Bet 3, Bet 6.
- **Read first:** `crates/core/src/kern.rs`, `crates/worker/src/deploy.rs` (KERN branch), `docs/integration-roadmap.md`.
- **Edit:** Add team-scoped encrypted KERN credentials (migration `0031`), fallback to instance `RUNWAY_KERN_*`, and design/implement remote image build artifact handoff (or registry push).
- **Verify:** Test against real `kern.tdvorak.dev` when authorized, otherwise mock HTTP tests + report live test as not run.
- **Done when:** Code + tests + docs updated, `ROADMAP.md` updated.

### T-10: Enterprise readiness gates

- **Goal:** Close remaining non-MVP gates:
  1. Write an ADR (`docs/adr-function-isolation.md`) designing per-function isolation, cold-start behavior, and resource accounting for `api/`.
  2. Add optional billing webhook/hook emit on `GET /api/v1/teams/{id}/usage` rollup snapshots.
  3. Live-verify Bitbucket deploys against a real `bitbucket.org` workspace (requires user-provided workspace credentials - mark blocked if unavailable).
- **Done when:** ADR + billing hooks shipped (or explicitly argued as non-goal in `DESIGN.md`), and Bitbucket status recorded honestly.

## Phase 11 Continuation (`T-11`..`T-18`)

See `ROADMAP.md` Phase 11 and `docs/external-dependencies.md` for the full
dependency audit, ownership exit paths, and measured baseline targets.

- **Next migration number:** `0033` (Phase 11 added `0032_perf_indexes.sql`). Never edit `0001..0032`.
- **Base commit state (`feat/airfield-overdrive`):** built on top of PR #159 (`8264017`); frontend foundation for `/docs`, `Airspace & deps`, Deployment `Flight Manifest`, Team `KERN executor`, ETag `304`, Tower SSE, single-call `Usage.tsx`, `/*#__PURE__*/` icon annotations, and zero-warning `oxlint` is already drafted and build-verified.
- **Baseline measurements on `8264017` (10 projects, 60 deployments, 120 metrics, 60 rum, 60 analytics, 20 notifications):**
  - `cargo test --workspace`: 126 passed, 0 failed (`2 + 38 + 83 + 3`).
  - Dashboard `dist/`: `788K` total JS (`index` 68K, `icons` 61K), `96K` CSS; `oxlint`: 7 warnings -> 0 warnings.
  - `GET /api/v1/projects`: avg `5.80ms`, `8990 B`.
  - `GET /api/v1/deployments?limit=500&hours=336`: avg `13.35ms`, `55649 B`.
  - `GET /api/v1/notifications`: avg `4.06ms`, `6168 B`.
  - `GET /api/v1/projects/:id/speed?days=30`: avg `4.56ms`, `373 B`.
  - `GET /api/v1/projects/:id/analytics?days=30`: avg `4.92ms`, `412 B`.
  - Usage N+1 (`teamUsage` + 10 `projectUsage`, 11 reqs): avg `28.63ms`, p95 `66.81ms`, `2049 B` vs single `teamUsage`: avg `4.12ms`, `189 B`.
  - `GET /api/v1/deployments/:id/preview`: avg `4.27ms`, `145 B`.
  - Job queue polling: `POLL_MS = 500` ms (`crates/worker/src/jobs.rs`).
- **Execution order:** `T-12` + `T-13` + `T-14` (Rust) + `T-11` (backend/CLI/MCP/embed `external-dependencies.md`) in parallel with `T-15` + `T-16` + `T-17` (frontend review/redo/polish), then `T-18` (gates, before/after bench, Playwright Night/Day 1440/390 visual QA).
- **Important:** Do not touch `main`, sibling worktrees, or unrelated Docker containers. Use a uniquely named throwaway Postgres container (for example `runway-p11-pg`) and remove it after QA.
