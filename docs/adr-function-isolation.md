# ADR: per-function isolation for `api/` handlers

Status: proposed design (not implemented). Scope: Runway's Vercel-compatible
static deployment runtime (`api/*.{js,ts,mjs,cjs}` handlers bundled by
esbuild and served by one `node:http` dispatcher per deployment). Next.js
route handlers in dockerfile mode are served by Next's own server and are
out of scope for this ADR.

## Context

Today every `api/` handler in a static deployment runs in the same Node
process as the static dispatcher (one container per deployment). That is
cheap, cold-start-free, and covers the common guestbook/contact-form
use case, but it means:

- one handler's crash or event-loop block takes down all handlers and the
  static routes for that deployment;
- every handler shares one heap/CPU budget; per-function memory limits
  and timeouts cannot be enforced;
- there is no cold-start accounting or per-function request/error
  metric, so usage metering only knows the deployment container.

Vercel's serverless functions get isolation, independent cold starts,
and per-function resource accounting. Closing that gap is the remaining
enterprise-readiness item from the Phase 8 audit.

## Decision

Keep the shared dispatcher as the default, and introduce an opt-in
per-function isolation tier selected by project config
(`config.functions_isolation = "shared" | "isolated"`, default
`"shared"`). Isolated mode runs each handler as its own short-lived
container/process instance on the deployment's existing runner image,
with the same service plane and env contract.

### Runtime shape

1. **Build phase (unchanged bundling).** The functions shim still
   bundles each handler to CJS (esbuild) and records a manifest
   `{ handler, bundle_file, source_glob }` in the deployment's
   `data/functions/<deployment_id>/`.
2. **Warm pool per deployment.** `functions-pool-<deployment_id>-<handler>`
   containers (one per handler, max 1 warm instance by default). The
   pool lives on the deployment's edge + workspace networks and is
   labelled with the same `runway.deployment_id` / `X-Runway-*`
   metadata as the serve container.
3. **Invocation.** The static serve container keeps the same-origin
   dispatcher. For paths matching a handler:
   - `shared`: dispatch in-process (today's behavior).
   - `isolated`: the dispatcher proxies the request (method, path,
     headers, body stream) to the handler's warm instance over the
     workspace network on an internal port. The handler executes the
     same Request/Response contract; the response streams back.
   - on connection reset/timeout, the dispatcher cold-starts a
     replacement instance, retries once for idempotent methods, and
     returns `502` with `x-runway-function-error: <code>` for others.
4. **Cold start.** Measure `container_created → first 200 /_internal/health`
   as `cold_start_ms`, record it on `deployment_metric` (new
   `metric_kind='function'` rows) and expose p50/p95 in the deployment
   stats endpoint. Warm instances remain up for `functions_warm_ttl_seconds`
   (default 300) after the last request; `0` means one-shot spawn/kill
   per request (strict isolation, high cold-start cost).
5. **Limits.** Reuse existing host-config primitives per handler:
   `config.cpus` / `config.memory` shared across the pool unless
   `config.function_limits.<handler>` overrides them; a per-request
   wall-clock timeout (`FUNCTION_TIMEOUT_SECONDS`, default 10s) and
   payload limit (`FUNCTION_MAX_BODY_BYTES`, default 4 MiB) are enforced
   by the dispatcher and the handler wrapper.

### Resource accounting

Add `function_metric` rows `(deployment_id, handler, ts, invocations,
errors, duration_ms, cold_start_ms, cpu_pct, mem_bytes, egress_bytes)`.
Sources:

- dispatcher counters per handler (invocations, errors, wall duration,
  cold starts);
- the existing monitor sampler extended to pool containers
  (`deployment_metric` rows keyed by `function:<handler>`).

`GET /api/v1/deployments/{id}/manifest` gains
`usage.function_invocations` and `usage.function_errors`; team/project
usage rollups sum them so billing hooks already emitted by
`GET /api/v1/teams/{id}/usage` carry function usage unchanged.

## Rollout and rollback

- Ship `isolated` behind the project config flag; default stays
  `shared` so no existing deployment changes behavior.
- On deploy/redeploy, pools are torn down by the same cleanup path as
  serve containers (`runway-dep-*` prefix + `runway.deployment_id` label;
  legacy `runner-*` containers are matched by the same label).
- `functions_warm_ttl_seconds = 0` provides the strict-isolation
  variant; roll back to `shared` by flipping the config and redeploying
  (bundled handlers are unchanged, so rollback needs no rebuild).

## Non-goals

- Multi-tenant network isolation beyond the per-deployment edge/workspace
  networks (one deployment is one trust boundary; fork-PR deployments
  already withhold project env and service tokens).
- ISR / edge middleware runtime (unchanged deliberate non-goals).
- Per-function persistent filesystems (handlers share the deployment's
  static output read-only; writable state belongs in KV/Blob or a
  provisioned storage).

## Consequences

- The dispatcher grows a proxy path, a warm-pool reconciler, and metrics,
  but stays inside the single `runway` binary (Bet 1): pool containers are
  Docker containers managed by the worker/reconcile loops, no new process
  or broker.
- Cold starts become measurable evidence instead of a claim, matching
  Bet 4.
- Billing hooks already on the team usage rollup pick up function usage
  without a new billing surface.

## Open questions

- Whether to cap total isolated instances per team (would ride the
  opt-in `INSTANCE_MAX_CONCURRENT_BUILDS`-style quota family).
- Whether to reuse the `api/` functions image as the handler runtime or
  the project's own runner image when they differ (recommend the
  functions image for consistency).
