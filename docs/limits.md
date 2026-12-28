# Limits and defaults

Real caps and defaults currently enforced by the code. Instance owners can
opt into additional quotas with `INSTANCE_*` env vars (see
[self-hosting](self-hosting.md)).

## Uploads and artifacts

| Limit | Default | Source |
|---|---|---|
| Upload deploy body | 512 MiB | `crates/api/src/routes/deployments.rs` |
| Avatar upload | 2 MiB, magic-byte checked (png/jpg/webp/gif/ico) | `crates/core/src/avatars.rs` |
| Source retention | shared upload tarball kept across sibling redeploys | `crates/worker/src/deploy.rs` |

## Managed services (`/_runway/*`)

| Limit | Default | Override |
|---|---|---|
| KV value size | 64 KiB | fixed in code |
| KV keys per project | 10,000 | `storage.config.quota_keys` |
| KV total bytes per project | 64 MiB | `storage.config.quota_bytes` |
| Blob total bytes per project | 1 GiB | `storage.config.quota_bytes` |
| Public blob reads | 5,000 per hour per IP+project | fixed in code |
| Service-plane rate limit | per-hour bucket, `429 {code:"rate_limited", retryAfterSeconds}` | fixed in code |

Exceeding KV/blob quotas returns `413 {code:"quota_exceeded", bucket, current, limit}`.

## Retention

| Thing | Default |
|---|---|
| Deployment logs | 7 days (`monitor::prune_older_than(7)`) |
| Analytics and RUM events | 90 days |
| Container metrics samples | 24 hours |
| Audit log | forever unless `AUDIT_RETENTION_DAYS` > 0 |
| Deployment retention | off unless `config.deployment_retention` is set |
| PR preview TTL | off unless `config.preview_ttl_hours` is set |

## Auth and rate limits

| Limit | Default |
|---|---|
| Login failures | 5 consecutive failures lock an email for 15 minutes, `429 rate_limited` |
| API key `last_used_at` writes | at most once per minute per key |
| Project-scoped key scopes | `read`, `deploy`, `env`, `manage` (empty = full) |
| MCP sessions | 30 minute TTL, 4096 concurrent |
| Toolbar cross-domain code | 30 second single-use handshake; toolbar JWT 7 days |

## Opt-in instance quotas (`INSTANCE_*`)

Unset = unlimited. Set on the `runway` service to enforce an admin policy:

| Env var | Bucket | Window |
|---|---|---|
| `INSTANCE_MAX_DEPLOYS_PER_DAY_PER_TEAM` | `deploys_per_day` | UTC day per team |
| `INSTANCE_MAX_CONCURRENT_BUILDS` | `concurrent_builds` | instance-wide in-flight deployments |
| `INSTANCE_BANDWIDTH_CAP_BYTES` | `bandwidth_bytes` | team bandwidth, UTC month |

A rejection returns `429` with `Retry-After` and:

```json
{
  "error": "quota exceeded for deploys_per_day",
  "code": "quota_exceeded",
  "bucket": "deploys_per_day",
  "current": 1,
  "limit": 1,
  "resetAt": "2026-12-25T00:00:00+00:00",
  "retryAfterSeconds": 49290,
  "suggestion": "wait for the daily reset or lower deployment frequency"
}
```
