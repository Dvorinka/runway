# Service plane — managed app primitives

Bet 8 (`DESIGN.md`). Status: **implemented (Phase 10)**. Reference:
Lakebed's built-in storage/database/auth (`docs.lakebed.dev`) — we
adopt the primitives and the sharp edges, not the capsule contract.

## Why

Every frontend deploy eventually needs two things: file uploads and a
datastore. Today both mean provisioning a whole service container
(Phase 5 storage provisioning) or bringing your own. The service plane
offers the zero-ops middle: primitives reachable same-origin at
`/_runway/*`, backed by Postgres + `data_dir`, billed by nothing —
self-hosted means the instance owner's disk is the only limit.

The `api/` functions shim is the private-data path: a static site that
needs server-side secrets writes one `api/` handler, which reads
`RUNWAY_SERVICE_TOKEN` from env and calls `/_runway/*` (or the
management API) like any server would. No new runtime required.

## Architecture

### Data-plane transport

Traefik file-provider routers, one per serving host, alongside the
existing `/_runway-rum` routers in `core::traefik::write_dynamic_config`:

```yaml
rule: "Host(`<host>`) && PathPrefix(`/_runway/`)"
service: runway@docker
# no middlewares — the token IS the auth; deployment protection
# (basicAuth) does not apply to the service plane
```

- `/_runway/` (trailing slash) does **not** match `/_runway-rum`
  (hyphen) — the two prefixes are disjoint; keep both routers. Rule
  priority is unaffected.
- `/_runway/` is a **reserved prefix**. Apps may not claim it; document
  in `docs/runway-json.md`. Routers are emitted **only for projects
  with at least one active primitive link** (`storage_project` row
  pointing at `type IN ('blob','kv')` with `status='active'`), which
  keeps the collision surface to opted-in projects.
- Fork-PR deployments: do not emit service-plane routers for aliases
  whose deployment is a fork preview (same untrusted-code rule as the
  env scrub — verify the fork marker on `deployment` at impl time;
  `deployment_rules.preview_forks` already identifies the class).
- Custom domains get the same routers as alias hosts — the host list
  (`rum_hosts` today) already covers both; rename the collection to
  `service_hosts` when both prefixes share it.

### Caller resolution

Reuse `rum.rs::project_for_host` — extract it to a shared module
(`routes/service.rs` or `core::`) since both beacons and the service
plane resolve Host → project identically: alias subdomain on
`DEPLOY_DOMAIN` first, then active custom domain. Resolution yields
the **project**, not the deployment — primitives are project-scoped;
the deployment only provides the host.

### Credentials

Two token classes, both stored in a new `service_token` table:

| | `rk_` secret | `rkp_` publishable |
|---|---|---|
| Format | `rk_` + 128-bit random, base64url | `rkp_` + 128-bit random, base64url |
| At rest | `token_enc` AES-GCM (`crypto.rs` pattern, like `password_enc`) **and** `token_hash` sha256 hex | same |
| Why enc+hash | env injection needs the raw value; request auth looks up by hash | same |
| Issued to | `RUNWAY_SERVICE_TOKEN` env on server-side runtimes; shown once on rotate | `GET /_runway/config`; also injectable as `RUNWAY_PUBLIC_TOKEN` (harmless — public by design) |
| Powers | everything, incl. `private/` namespaces | `public/` namespace only: public blob upload, KV under `public/` keys, public reads |
| Fork-PR deploys | **never injected** (withheld with project env vars) | injected — public by design |

One live `secret` + one live `publishable` row per project
(partial unique index on `(project_id, kind) WHERE revoked_at IS NULL`).
Rotation revokes the old row and inserts a new one; the secret takes
effect on the next deploy (env snapshot semantics — document it).
Token rows are created lazily on first primitive enable or first
`/_runway/config` hit.

Auth on data-plane requests: `Authorization: Bearer <token>` — accept
both classes, resolve hash → row → project, enforce kind rules per
endpoint. Update `last_used_at` (throttled — once per minute per token
is enough; don't write per request).

### Env injection

`core::deploy` runtime env map (the `RUNWAY_*` block, ~line 450)
gains, only when the project has ≥1 active primitive link:

- `RUNWAY_SERVICE_TOKEN=<rk_ secret>` — withheld when the deployment
  is a fork-PR build (same branch that strips project env vars).
- `RUNWAY_PUBLIC_TOKEN=<rkp_>` — always safe to inject.

These are injected at deploy time, never stored as `env_var` rows, so
they never appear in `env list`/dashboard editors — same as the
existing `RUNWAY_*` system vars. Reaches deployment containers
(`runway-dep-*`, incl. the functions shim - verify env plumbing on the
shim path at impl time), and SSR/dockerfile runtimes.

## Primitives

Both are `storage` rows with `storage_project` links — the existing
provision/link/env-filter machinery applies unchanged. Provisioning is
a no-op: the row flips `pending → active` immediately (no container,
no job work beyond the status flip — reuse the job for uniformity).

### KV — `storage.type='kv'`

The CHECK constraint already allows `'kv'` (devpush parity) — **no
constraint change needed**.

```sql
CREATE TABLE kv_entry (
    project_id   VARCHAR(32) NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    key          TEXT NOT NULL,
    value        BYTEA NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, key)
);
```

- Key: 1–1024 bytes, charset `[A-Za-z0-9._~/-]` plus `%`-decoded
  UTF-8; reject `..` segments and leading `/`. Publishable callers may
  only touch keys starting `public/`; `rk_` touches anything.
- Value: opaque bytes ≤ **64 KiB** (Lakebed's per-field cap; revisit
  if users need more — document the limit in `docs/limits.md`).
- Endpoints (data plane):
  - `GET /_runway/kv/{key}` → value bytes + stored content-type
  - `PUT /_runway/kv/{key}` → upsert (body = value, `content-type`
    header stored; default `application/octet-stream`)
  - `DELETE /_runway/kv/{key}` → 204, idempotent
  - `GET /_runway/kv?prefix=&cursor=` → `{entries:[{key,size,
    updatedAt}], nextCursor}` — keyset pagination on
    `(project_id, key)` ordered scan; page size 100
- Writes from `rkp_` are per-project rate-limited (see Limits).

### Blob — `storage.type='blob'`

Needs a migration widening the `storage.type` CHECK to include
`'blob'` (constraint is inline — auto-named `storage_type_check`).

```sql
CREATE TABLE blob_object (
    id           VARCHAR(32) PRIMARY KEY,
    project_id   VARCHAR(32) NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    key          TEXT NOT NULL,             -- 'public/<rand>' | 'private/<rand>'
    name         TEXT,                      -- optional original filename, display only
    content_type TEXT NOT NULL,
    size         BIGINT NOT NULL,
    path         TEXT NOT NULL,             -- data_dir-relative object path
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, key)
);
```

- **Keys are server-assigned and unguessable**: `<visibility>/<128-bit
  random>`. Callers may pass `?name=` (stored as `name`, sanitized,
  ≤255 chars, display-only). Rationale: stable user-chosen keys like
  `public/avatar.png` are guessable → enumeration/defacement; the
  unguessable key IS the read credential for public objects (Lakebed's
  model — "treat the URL as a read credential"). Apps store the
  returned key/URL in KV or their own DB.
- Bytes live at `data_dir/blobs/<project_id>/<object_id>` — same
  filesystem pattern as avatars/logs/uploads. Write via temp file +
  rename (atomic, per AGENTS.md traefik-config rule spirit).
- Visibility derives from the key prefix:
  - `public/` GET — **unauthenticated** (unguessable key = credential);
    `Cache-Control: public, max-age=3600`
  - `private/` GET — `rk_` only; `Cache-Control: private, no-store`
  - PUT `public/` — `rk_` or `rkp_` (rate-limited)
  - PUT/DELETE `private/` — `rk_` only
  - DELETE any — `rk_` only (publishable cannot delete)
- Download hardening (all GETs): `X-Content-Type-Options: nosniff`,
  sandboxing `Content-Security-Policy`
  (`default-src 'none'; sandbox`), and anything stored as
  HTML/JavaScript content-type is served `application/octet-stream`
  with `Content-Disposition: attachment` — never renderable. Block
  uploads whose declared content-type is executable/installer/script/
  HTML/JS **or** whose leading bytes match PE/ELF/Mach-O/class/shebang
  magic (Lakebed's blocked-type list is the spec).
- Per-project quota: total `blob_object.size` ≤ **1 GiB** default,
  overridable per storage row via `config.quota_bytes`. KV quota:
  ≤ 10k keys / 64 MiB per project default, `config` overrides.

## Management surface (Bet 5 — all three faces)

REST under `/api/v1/projects/{id}/services` (team RBAC same as other
project mutations — `member`+ read, `creator`+ write):

| Endpoint | Purpose |
|---|---|
| `GET /services` | primitives + usage (kv keys/bytes, blob objects/bytes, token kinds) |
| `POST /services/{blob\|kv}` | enable — creates storage row + link, mints token pair |
| `DELETE /services/{blob\|kv}` | disable — stops routers/env injection, **retains data**; `?purge=true` deletes rows+files (name-confirm like project delete) |
| `POST /services/{prim}/rotate` | rotate token pair; secret returned once |
| `GET /services/blob/objects?prefix=` | object browser (moderation) |
| `DELETE /services/blob/objects/{id}` | owner delete any object |
| `GET /services/kv/entries?prefix=` | KV browser for dashboard/CLI |

CLI: `runway service ls|enable|disable|usage|rotate` (+ `--json` on
reads, `--yes` on disable/purge). MCP: `list_services`,
`service_usage`, `rotate_service_token`, `list_blob_objects`,
`delete_blob_object`, `kv_entries` — added to the existing 31.

Dashboard: Storage tab lists `blob`/`kv` rows alongside container
types; a per-primitive panel shows usage meters, object/entry browser,
and token rotate (secret shown once). `storage_project.environment_ids`
keeps its meaning for container types; env-filtered injection for
primitives is **v2** (v1 injects the token on every deployment of the
project).

`runway-kit` npm SDK (optional polish): fetch wrappers for
`/_runway/config` + `/kv` + `/blob` that read `RUNWAY_PUBLIC_TOKEN`
server-side fallback `RUNWAY_SERVICE_TOKEN`. Raw HTTP works without
it — ship after the plane proves out.

## Data model — migrations

- `0026_service_tokens.sql` — `service_token` table (id, project_id,
  kind CHECK secret|publishable, token_enc, token_hash UNIQUE,
  created_at, last_used_at, revoked_at) + partial unique live index.
- `0027_service_primitives.sql` — `kv_entry`, `blob_object` tables;
  widen `storage_type_check` to include `'blob'`.
- `0028_cron_http.sql` (Phase 9) — `cron_job` gains `kind`
  ('deploy'|'http', default 'deploy'), `http_path`, `http_method`,
  `secret_enc`, `last_status`, `last_error`.
- Scoped API keys (Phase 9) — `api_key` gains `project_id NULL
  REFERENCES project(id)` + `scopes JSONB`; NULL project = global
  (today's behavior).

## Limits and errors

- Data-plane writes: per-project fixed-window counters in-process
  (single binary — no Redis): `rkp_` blob PUT 60/hour, KV PUT
  600/hour, per-IP+project 300/hour on public GETs. Exceed →
  `429 {code:"rate_limited", retryAfterSeconds}`.
- Quota exceed → `413 {code:"quota_exceeded", bucket:"blob_bytes"|
  "kv_keys"|"kv_bytes", current, limit}` — Lakebed's bucketed shape.
- All data-plane errors: `{error:{code,message}}` matching existing
  API style; never leak whether a `private/` key exists to
  unauthenticated callers (404, not 403).
- `GET /_runway/config` response: `{publicToken, services:{blob:bool,
  kv:bool}}` — no secrets, safe to cache briefly client-side.

## Edge cases / decisions log

- **Public blob GET is unauthenticated** — the unguessable key is the
  credential (Lakebed/S3-presign model). Keys must never be
  user-chosen; enforced server-side.
- **Publishable KV writes to `public/`** are allowed by default —
  guestbook-class apps are the point (Bet 3). Bounded by quotas +
  rate limits; `storage_project.secrets.public_write=false` disables
  per link.
- **Deployment protection bypass**: service-plane routers carry no
  `protect` middleware — the token is the auth, and preview
  deployments need working service calls for the app's own JS.
  Private namespaces stay `rk_`-gated regardless.
- **Token rotation lag**: env is a deploy-time snapshot; a rotated
  `rk_` keeps working on already-running deployments until next
  deploy. `rkp_` rotation is immediate (looked up per request).
- **Fork previews**: no `rk_` env, no service-plane routers — public
  primitives are simply absent on fork deployments.
- **Deleted/disabled primitive**: routers stop being emitted on the
  next reconcile; in-flight requests 404. Data retained unless
  `?purge=true`.
- **App path collision**: `/_runway/` reserved; an app shipping its
  own `/_runway/*` route gets shadowed only if the project enabled a
  primitive — acceptable, documented.

## Out of scope (v1)

- Per-environment primitive scoping (v2: honor
  `storage_project.environment_ids` for env injection + routers).
- Signed URLs / expiry for private blobs (presigned-GET v2 if asked).
- KV secondary indexes, watchers, or reactive subscriptions — that
  way lies the capsule contract (non-goal).
- Platform auth for end users (guests/Google) — apps bring their own;
  revisit only inside a managed-app product bet.
- S3-compatible API surface — the `/_runway/blob` REST is the
  contract; an S3 shim is a possible v2 adapter, not a commitment.
