# Self-hosting

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/install.sh | bash
```

Interactive setup: chooses local vs. domain install, asks for the
dashboard hostname (deployments default to `<name>.<that-host>`; extra
domains attach per project later), TLS mode (Let's Encrypt /
Cloudflare Tunnel / external proxy), ports, optional SMTP, and the
owner account. The owner email requires a password —
skipping the account asks for the registration policy instead:
restricted to an address you name (seeded into the sign-up allowlist),
or open (then an owner account is mandatory, since the first
registrant becomes instance admin). The allowlist stays manageable in
Settings. Then it writes `.env` and brings
up `compose/production.yml` (runway + postgres + traefik). Re-runs offer
to keep an existing `.env`. For unattended installs, `-y` reads the env
vars instead of prompting:

```bash
RUNWAY_DIR=/opt/runway RUNWAY_MODE=domain \
APP_HOSTNAME=apps.example.com DEPLOY_DOMAIN=deploy.example.com \
TLS_MODE=le ACME_EMAIL=you@example.com \
  bash install.sh -y
```

`RUNWAY_VERSION` pins a release tag; `RUNWAY_REF` selects a git ref.
From a checkout, `./install.sh` installs in place. First run: create the
owner account via `runway bootstrap` or the dashboard signup (gated by
the allowlist).

## Required env

| Var | Purpose |
|---|---|
| `APP_HOSTNAME` | dashboard/API host |
| `DEPLOY_DOMAIN` | wildcard base for deployment URLs |
| `DATABASE_URL` | postgres DSN |
| `SECRET_KEY` | JWT/session signing |
| `ENCRYPTION_KEY` | secret encryption at rest |
| `ACME_EMAIL` | Let's Encrypt (direct-IP mode) |

## Sign-in methods

Email + password always works. Optional extras, all off by default and
hidden from the login page until configured (`GET /api/auth/providers`
reports which are on):

- **SMTP** (`SMTP_HOST/PORT/USER/PASSWORD/FROM/TLS`) — enables
  magic-link sign-in, email verification, and team-invite mail.
- **GitHub/Google OAuth** (`GITHUB_OAUTH_CLIENT_ID/SECRET`,
  `GOOGLE_CLIENT_ID/SECRET`) — standalone OAuth apps; register the
  callback as `{scheme}://{APP_HOSTNAME}/api/auth/oauth/{provider}/callback`.
- **OIDC** (`OIDC_*`) — enterprise SSO, discovery-URL driven.
- **TOTP 2FA** — per-user, in Settings; no env needed.

Auth endpoints are throttled in-process: five failed password or TOTP
attempts lock the account for 15 minutes (`429`), and magic-link mail
is limited to one send per address per minute.

## Optional instance policy and hooks

All off by default (unset = unlimited/no-op):

| Var | Purpose |
|---|---|
| `INSTANCE_MAX_DEPLOYS_PER_DAY_PER_TEAM` | Cap deployments per team per UTC day |
| `INSTANCE_MAX_CONCURRENT_BUILDS` | Cap in-flight deployments instance-wide |
| `INSTANCE_BANDWIDTH_CAP_BYTES` | Cap per-team monthly container bandwidth (rx+tx) |
| `BILLING_WEBHOOK_URL` | POST a signed `usage.rollup` snapshot on `GET /api/v1/teams/{id}/usage` |
| `BILLING_WEBHOOK_SECRET` | HMAC-SHA256 key for `X-Runway-Signature` on billing hooks |
| `AUDIT_RETENTION_DAYS` | Prune `audit_log` after N days (0 = keep forever) |
| `RUNWAY_DISABLE_EDGE_RECONCILE` | Skip attaching an existing Traefik container to dynamic edge networks (isolated test fixtures; default off) |

Rejected deployments return `429` with `Retry-After` and the structured
`quota_exceeded` body; see `docs/limits.md`.

KERN builds can use per-team credentials stored encrypted via
`PUT /api/v1/teams/{id}/kern`; the instance fallback envs are
`RUNWAY_KERN_URL`, `RUNWAY_KERN_TOKEN`, `RUNWAY_KERN_PROJECT`.

## Networking

Two ways to get traffic in:

- **Direct IP + ACME** — point DNS at the host; Traefik terminates TLS.
- **Cloudflare tunnel** — set `CF_API_TOKEN` + `CF_ACCOUNT_ID` (the
  installer asks for them); the platform provisions the instance tunnel
  and DNS for `APP_HOSTNAME` and `*.DEPLOY_DOMAIN`. Works behind CGNAT —
  cloudflared dials out, so no open ports or public IP needed. Create
  the token at dash.cloudflare.com → My Profile → API Tokens → Custom
  token with `Account — Cloudflare Tunnel: Edit`,
  `Account — Account Settings: Read`, `Zone — DNS: Edit`,
  `Zone — Zone: Read`; resources: your account and the zone covering
  `DEPLOY_DOMAIN`. The account ID is on the zone Overview page sidebar.
  The domain's DNS must already live on Cloudflare.

Set `DISABLE_TLS=true` when an upstream edge handles TLS. Runway's managed
Cloudflare tunnel uses HTTPS for public links automatically. For a manually
managed TLS proxy, also set `URL_SCHEME=https` so deployment links, webhooks,
and dashboard previews use the public scheme.

Runway uses the first active custom domain serving production as a project's
primary URL. Select **Make primary** on the Domains tab to choose a different
production domain. Generated Runway URLs remain available below the custom domains.

The Domains tab manages the **Runway site toolbar** (on by default,
toggleable per project via `config.site_toolbar.enabled`). Static
deploys auto-inject `<script defer src="/_runway/toolbar/loader.js"></script>`
and Traefik routes `/_runway/toolbar/*` to the API at priority 250.
For SSR or custom server apps, add that same-origin `<script>` tag to
your HTML layout. Anonymous visitors receive `200 { authenticated: false }`
with no overlay rendered. Team members get live container stats, page
vitals, analytics, speed insights, logs, redeploy, rollback, and
reconcile. On cross-domain custom sites, open via **Open site with
toolbar** in the dashboard (or press `Alt+Shift+R` on the site) to
complete the first-party `__runway_tb` cookie handoff.

Live previews use a per-project `?_runway_preview=<token>` Traefik
sibling router (priority 200) that clears `X-Frame-Options` and emits
`Content-Security-Policy: frame-ancestors <dashboard-origin>` for the
dashboard iframe only; public traffic keeps the site's original headers.

> **Docker Desktop caveat.** `runway serve` run directly on the host
> against a Docker Desktop socket (the `desktop` docker context on
> macOS/Windows/Linux) cannot complete deployments: the readiness probe
> reaches containers on their bridge IPs, which are not routable from
> outside the Docker Desktop VM. Builds succeed; deployments then time
> out at `Timed out waiting for app readiness`. Use the compose stack
> (API runs in-container) or a Linux host with the daemon on
> `/var/run/docker.sock` — both reach bridge IPs natively.

### Docker network pools

Every running deployment gets its own bridge network, and an environment
keeps two deployments running (current and rollback target). Docker's
default pools hold about 30 networks, so an instance with 15 projects runs
out and deploys fail with `all predefined address pools have been fully
subnetted`. Widen the pools before that happens:

```json
{ "default-address-pools": [
    { "base": "10.64.0.0/12",  "size": 24 },
    { "base": "172.16.0.0/12", "size": 24 } ] }
```

Save it as `/etc/docker/daemon.json` (merge with existing keys, pick ranges
your LAN and VPN do not use) and restart Docker. Existing networks keep
their subnets.

## Git providers

Push-to-deploy hooks for self-hosted forges. Each provider's inbound
webhook is armed by its own secret env var:

- `GITEA_WEBHOOK_SECRET` (shared by Forgejo), `GITLAB_WEBHOOK_SECRET`,
  `BITBUCKET_WEBHOOK_SECRET` — point the repo's hook at
  `{scheme}://{APP_HOSTNAME}/api/{provider}/webhook` with the same
  secret. Gitea signs with `X-Gitea-Signature` (HMAC-SHA256 hex); the
  handler verifies before touching the payload.
- Self-hosted Gitea blocks private-IP webhook targets by default —
  set `webhook.ALLOWED_HOST_LIST` in `app.ini` (e.g. `*` or your host's
  subnet) or deliveries are denied before they leave the forge.
- The hook URL must be reachable *from the forge*, so `localhost`
  only works when both share a network namespace; use the LAN IP or
  `host.docker.internal` for containerized forges.

## Remote Docker nodes

The easy path needs one command on the machine. Settings → Remote Docker
nodes → **Get install command** mints a 24-hour `rnod_…` token and prints:

```bash
curl -fsSL https://<your-runway>/install-node.sh | \
  sudo RUNWAY_URL=https://<your-runway> RUNWAY_TOKEN=rnod_… sh
```

The installer checks preflights (root, systemd, openssl, curl), installs
Docker if absent (`RUNWAY_SKIP_DOCKER_INSTALL=1` refuses instead),
generates a dedicated CA + server + client certs under
`/etc/docker/runway-tls/`, drops a systemd unit that puts dockerd on
`tcp://0.0.0.0:2376 --tlsverify` alongside the unix socket, then POSTs
the client material and machine inventory to `/api/v1/nodes/checkin`.
The node lands as **waiting** — approve it in Settings → Nodes (or
`runway nodes approve <name>`) before deployments can route to it.

Prereqs on the node: Linux + systemd, amd64/arm64, outbound IPv4 to reach
the control plane, and an address Runway can dial back on (`RUNWAY_HOST`
overrides auto-detection; private IPs only work on a shared LAN/tunnel).
Firewalls: inbound `2376/tcp` from the control plane, plus the published
app ports Traefik proxies to (`49152+`).

CLI equivalent: `runway nodes add --command [--expires <hours>]`,
`nodes ls`, `nodes approve|rm <id|name>`, `nodes token ls|rm <id>`.

Manual setup stays available under **Manual setup**: register
`tcp://host:2375` (plaintext — trusted networks only) or `:2376` and use
the `mTLS` action to generate a per-node CA and one-time server bundle:

```
dockerd --tlsverify \
  --tlscacert=/etc/docker/runway/ca.pem \
  --tlscert=/etc/docker/runway/server.pem \
  --tlskey=/etc/docker/runway/server-key.pem \
  -H tcp://0.0.0.0:2376
```

Install on the node, restart dockerd, then **Check**. App containers
publish an allocated host port (`49152+`) that Traefik routes
`http://{node.host}:{port}` to — no extra software on the node.
Upload/static deploys stay local (artifacts are host files).

## Runner images

Runner images are the build/runtime base images for deployments, not
long-lived app containers (those are `runway-dep-*`; see "Containers and
labels" above). Common runtimes use official images pinned by digest
(`node`, `python`, `pypy`, `golang`, `oven/bun`, `php-fpm`,
`dunglas/frankenphp`, and `static-web-server`). The remaining specialized composite slugs still
pull `ghcr.io/devpushhq/runner-*` on demand. Private registries, mirrors,
or an air-gapped host override any runner and the two build helpers via
`$DATA_DIR/runner-overrides.json`:

```json
{
  "runners": { "node-20": { "image": "registry.internal/node:20@sha256:..." },
               "bun-1.3": { "enabled": false } },
  "fetch_image": { "image": "registry.internal/alpine-git@sha256:..." },
  "functions_base": { "image": "registry.internal/runway-functions-base:0.25.10" }
}
```

`enabled: false` blocks a slug/image with a clear deploy error. The
functions base image is built once per daemon from a pinned
`node:24-alpine` digest with esbuild baked in; set `functions_base` to a
prebuilt mirrored image to avoid npm access on first functions deploy.
The file is read per call - edits take effect without a restart.

## Upgrades

`scripts/update.sh` moves the install to a new ref and rebuilds the
stack — `--ref <tag>` to pin, `--backup` to snapshot first. It works
on both install shapes: git checkouts fetch + checkout; tarball
installs get an archive overlay that preserves `.env` and `data/`.
Migrations are embedded and run at startup; they are numbered and
idempotent — never edit an applied migration.

## Operations

- `scripts/status.sh` — compose state, `/health` reachability, version.
- `scripts/restart.sh` — in-place restart with a health wait.
- `scripts/backup.sh` / `scripts/restore.sh` — Postgres + data dir
  archives under `backups/`; restore replaces the current data dir and
  database after a confirmation prompt (`--yes` to skip).
- **Backups are not scheduled for you.** Add a root cron entry, and copy
  the archives off the host:

  ```
  15 3 * * * /opt/runway/scripts/backup.sh >>/var/log/runway-backup.log 2>&1
  45 3 * * * find /opt/runway/backups -name 'runway-*.tar.gz' -mtime +14 -delete
  ```
- `scripts/uninstall.sh` — removes the stack, Runway-managed
  containers (including legacy `runner-*` deployment containers matched
  by `runway.deployment_id`), data dir, and `.env` after a typed
  confirmation (`--yes`, `--keep-data`, `--skip-backup`).
- Deploy logs: `data/logs/<deployment>.log`, 7-day retention.
- Retention sweep (daily, at boot): analytics and RUM events >90d,
  expired/used magic-link tokens, expired/revoked node tokens >7d, read
  notifications >30d. Unread notifications are kept.
- Metrics: sampled every 30s per running deployment; purge via
  `config.deployment_retention`.
- Health: `config.health_check` probes running containers; `unhealthy`
  feeds crash notifications + status pages.
- Edge: Traefik file provider under `data/traefik/` — regenerated on
  edge-sensitive config changes; inspect there when routing surprises.

### Containers and labels

Runway application containers are named `runway-dep-<id12>` and carry
`com.runway.role=deployment`, `runway.role=deployment`,
`runway.deployment_id`, `runway.project_id`, `runway.team_id`, and
`runway.display_name`. Throwaway build/fetch helpers are
`runway-build-<id12>` / `runway-fetch-<id12>` with matching
`runway.role=build|fetch` labels; every Runway-created container also has
`runway.managed=true`. They are deployed apps, not CI runners.

Containers created before the rename keep their old `runner-<id7>` name
and continue serving until replaced or removed; both old and new names
are matched by the `runway.deployment_id` label. A retry/redeploy removes
the legacy container before creating the new one. To audit live
deployments:

```
docker ps --filter label=com.runway.role=deployment \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Label "runway.display_name"}}'
```

The runner images documented below are build/runtime base images; they
are not the long-lived containers serving your deployments.
