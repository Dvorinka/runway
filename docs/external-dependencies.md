# External Dependencies and Self-Sufficiency Analysis

This document catalogs every library, runtime image, database, service, and
outside-our-control endpoint that Runway relies on across the frontend,
backend, database, and build/ops pipeline.

Control classes:

- **Owned**: built and maintained inside this repository with zero external runtime calls.
- **Self-hosted third-party**: upstream open-source daemon or container image that Runway runs locally on operator hardware.
- **External SaaS (optional)**: internet API outside Runway's control; the platform degrades or disables only that integration when unset.
- **External registry / build-time**: only contacted when building images, pulling dependencies, or fetching updates.

## Summary Matrix

| Layer | Component | Control | Required | Target / Default | Exit Path |
| --- | --- | --- | --- | --- | --- |
| Frontend | Ubuntu Sans / Mono fonts | Owned (bundled) | Yes | `@fontsource-variable/*` local `.woff2` | None needed |
| Frontend | Airfield SVG icon set | Owned | Yes | `dashboard/src/components/icons.tsx` | None needed |
| Frontend | Speed Insights + Analytics | Owned | No | `/_runway-rum` in instance Postgres | None needed |
| Frontend | Site toolbar overlay | Owned | No | `/_runway/toolbar/*` Shadow DOM | Disable per project |
| Frontend | In-app docs (`/docs`) | Owned | Yes | Embedded `GET /docs.json` + `/llms-full.txt` | None needed |
| Frontend | `@sentry/react` | External SaaS (optional) | No | `VITE_SENTRY_DSN` (Rustrak or Sentry) | Leave unset |
| Frontend | Cloudflare Insights CSP | External SaaS (optional) | No | `https://static.cloudflareinsights.com` | Only active behind CF proxy |
| Frontend | 3rd-party analytics presets | External SaaS (optional) | No | `cloud.umami.is`, `app.rybbit.io`, `plausible.io` | Use built-in analytics |
| Backend | Docker Engine | Self-hosted third-party | Yes | Host `/var/run/docker.sock` | Podman/remote node API |
| Backend | Docker Socket Proxy | Self-hosted third-party | Yes (compose) | `tecnativa/docker-socket-proxy` | Mirror image internally |
| Backend | Traefik v3.6 | Self-hosted third-party | Yes | `traefik:v3.6` | Mirror image internally |
| Backend | Static Web Server | Self-hosted third-party | Static apps | `joseluisq/static-web-server:2-alpine` | Override in `runner-overrides.json` |
| Backend | Devpush runner images (10) | Self-hosted third-party | Build time | `ghcr.io/devpushhq/runner-*:1.0.x` | Override in `runner-overrides.json` |
| Backend | Official Node runner images | Self-hosted third-party | Node 22/24 | `node:22-bookworm`, `node:24-bookworm` | Override in `runner-overrides.json` |
| Backend | Team storage images | Self-hosted third-party | Only if created | `postgres:16-alpine`, `mongo:7`, `redis:7-alpine`, `alpine:3` | Use managed `kv`/`blob` service plane |
| Backend | Cloudflare API + `cloudflared` | External SaaS (optional) | No | `api.cloudflare.com/client/v4`, `cloudflare/cloudflared:2025.2.0` | Direct IP + ACME |
| Backend | Let's Encrypt ACME | External SaaS (optional) | Direct TLS only | TLS-ALPN-01 via Traefik | Set `DISABLE_TLS=true` behind edge TLS |
| Backend | GitHub / GitLab / Bitbucket | External SaaS (optional) | No | `api.github.com`, `gitlab.com`, `api.bitbucket.org` | Self-hosted Gitea/Forgejo or `upload` |
| Backend | GitHub / Google OAuth / OIDC | External SaaS (optional) | No | Provider OAuth/discovery URLs | Built-in Argon2id + TOTP + `ak_` keys |
| Backend | SMTP relay (`lettre`) | External SaaS (optional) | No | `SMTP_HOST` | Logs mail locally when unset |
| Backend | Sentry / Rustrak (`sentry`) | External SaaS (optional) | No | `SENTRY_DSN` | Self-host Rustrak or leave unset |
| Backend | KERN remote CI | Self-hosted third-party (opt) | No | `RUNWAY_KERN_URL` / team `kern_credential` | Build locally on Docker host |
| Backend | Webhooks & billing hook | External SaaS (optional) | No | User-configured URLs, `BILLING_WEBHOOK_URL` | Leave unset |
| Database | PostgreSQL 17 | Self-hosted third-party | Yes | `postgres:17-alpine` (`DATABASE_URL`) | Sole datastore; no Redis/Loki |
| Storage | Local filesystem | Owned | Yes | `DATA_DIR` / `HOST_DATA_DIR` | Back up with `scripts/backup.sh` |
| Build/Ops | Dockerfile base images | External registry | Image build | `node:22-bookworm-slim`, `rust:1-bookworm`, `debian:bookworm-slim` | Mirror in private registry |
| Build/Ops | Package registries | External registry | Build time | `crates.io`, `registry.npmjs.org`, app registries | Vendoring / registry cache |
| Build/Ops | Distribution & updates | External SaaS (optional) | Ops updates | GitHub Releases + `ghcr.io/dvorinka/runway` | Build and load locally |
| Build/Ops | `get.docker.com` | External SaaS (optional) | Node install | `scripts/node-install.sh` | Pre-install Docker on node |
| Build/Ops | CI & security checks | External SaaS (optional) | Repo CI | GitHub Actions, KERN, Trivy, OSV, Gitleaks, HEXU, Mira | Run checks locally / on KERN |

## 1. Frontend (`dashboard/`, `toolbar*`, `packages/runway-kit/`)

### Fully owned at runtime

- **Typography**: Ubuntu Sans Variable (`wdth` 75-100) and Ubuntu Sans Mono Variable ship locally via `@fontsource-variable/ubuntu-sans` and `@fontsource-variable/ubuntu-sans-mono`. Zero requests to Google Fonts.
- **Icons**: Airfield SVG icon set in `dashboard/src/components/icons.tsx`. Zero Lucide runtime dependency or icon CDN.
- **First-party telemetry**: Speed Insights (Core Web Vitals) and privacy-preserving web analytics post to `/_runway-rum` on the deployment's own origin and store rows in instance Postgres (`rum_event`, `analytics_event`).
- **Site toolbar**: served from `/_runway/toolbar/*` by `runway-api` using embedded static JS/CSS.
- **Docs viewer**: `/docs` renders Runway's own embedded `GET /docs.json` and `GET /llms-full.txt` payload with zero external calls.
- **Client SDK**: `packages/runway-kit` is zero-dependency ESM TypeScript using native `fetch`.

### External touches

- **`@sentry/react`**: dynamically imported only when `VITE_SENTRY_DSN` is supplied at build time (`dashboard/src/main.tsx`). Compatible with self-hosted Rustrak or Sentry.
- **CSP allowlist (`crates/api/src/lib.rs`)**: `script-src` allows `https://static.cloudflareinsights.com` so Cloudflare-proxied instances do not trip CSP errors when Cloudflare injects its beacon. Remove if you never proxy through Cloudflare.
- **Third-party analytics presets (`dashboard/src/pages/project/analytics.tsx`)**: templates for Umami (`cloud.umami.is`), Rybbit (`app.rybbit.io`), Plausible (`plausible.io`), and Google Site Verification meta tags. Completely dormant unless a project owner pastes them in.
- **Secondary documentation source link**: the in-app `/docs` viewer provides an optional link to `https://github.com/Dvorinka/runway` for browsing raw files; primary navigation stays on-instance.

## 2. Backend (`crates/core`, `crates/api`, `crates/worker`, `crates/cli`)

### Self-hosted third-party containers and daemons

These run on operator hardware under operator control, though the upstream binaries/images are built elsewhere:

1. **Docker Engine** - executes builds, app containers, static servers, storage engines, and `cloudflared` sidecars.
2. **`tecnativa/docker-socket-proxy`** - privilege boundary in `compose/development.yml` and `compose/production.yml` so `runway` never mounts `/var/run/docker.sock` directly.
3. **`traefik:v3.6`** - edge HTTP/HTTPS router reading atomic YAML files from `data_dir/traefik`.
4. **`joseluisq/static-web-server:2-alpine`** - serves static deployment output directories (`static-web` runner slug).
5. **Runner build images (`crates/core/src/presets.rs`)** - largest external upstream coupling in the repo:
   - `python-3.12`: `ghcr.io/devpushhq/runner-python-3.12:1.0.1`
   - `pypy-3.11`: `ghcr.io/devpushhq/runner-pypy-3.11:1.0.1`
   - `node-20`: `ghcr.io/devpushhq/runner-node-20:1.0.1`
   - `bun-1.3`: `ghcr.io/devpushhq/runner-bun-1.3:1.0.1`
   - `go-1.25`: `ghcr.io/devpushhq/runner-go-1.25:1.0.1`
   - `php-fpm-8.3`: `ghcr.io/devpushhq/runner-php-fpm-8.3:1.0.4`
   - `php-fpm-node-8.3`: `ghcr.io/devpushhq/runner-php-fpm-node-8.3:1.0.4`
   - `frankenphp-8.3`: `ghcr.io/devpushhq/runner-frankenphp-8.3:1.0.2`
   - `frankenphp-node-8.3`: `ghcr.io/devpushhq/runner-frankenphp-node-8.3:1.0.2`
   - `frankenphp-node-worker-8.3`: `ghcr.io/devpushhq/runner-frankenphp-node-worker-8.3:1.0.2`
   - `node-22`: `node:22-bookworm`
   - `node-24`: `node:24-bookworm`
   - `static-web`: `joseluisq/static-web-server:2-alpine`
   - **Migration path (zero code changes):** write `data_dir/runner-overrides.json` mapping any slug to your own mirrored or rebuilt image (`{ "runners": { "node-20": { "image": "registry.internal/runway-node:20", "enabled": true } } }`). Setting `"enabled": false` disables a runner.
6. **Provisioned team storage containers (`crates/worker/src/storage.rs`)**:
   - `postgres:16-alpine`, `mongo:7`, `redis:7-alpine`, and `alpine:3` (used to wipe root-owned bind mounts on delete).
   - **Zero-container alternative:** Phase 10 managed `kv` and `blob` primitives run directly inside instance Postgres + `data_dir/blobs`.

### External SaaS and internet APIs (all optional)

Every outbound internet API degrades cleanly when unconfigured:

- **Cloudflare API (`https://api.cloudflare.com/client/v4`) + `cloudflare/cloudflared:2025.2.0`**: optional CGNAT tunnels and one-click DNS records (`CF_API_TOKEN` + `CF_ACCOUNT_ID` or per-team token). Direct-IP deployments need zero Cloudflare involvement.
- **Let's Encrypt ACME (TLS-ALPN-01)**: active only when `DISABLE_TLS=false` for direct-IP certificates.
- **Git providers**:
  - GitHub App (`api.github.com`, `github.com`, or `GITHUB_API_URL` for GHE)
  - GitLab (`https://gitlab.com` default, configurable self-hosted `base_url`)
  - Bitbucket (`https://api.bitbucket.org` default, configurable `base_url`)
  - Gitea / Forgejo (always self-hosted `base_url`)
  - **Zero-provider mode:** `repo_provider = "upload"` (`runway deploy`) requires no git host at all.
- **Identity providers**: GitHub OAuth (`github.com/login/oauth/*`), Google OAuth (`accounts.google.com`, `oauth2.googleapis.com`, `openidconnect.googleapis.com`), or custom `OIDC_DISCOVERY_URL`. Built-in Argon2id email/password + TOTP 2FA + `ak_` API keys need no external IdP.
- **SMTP relay (`lettre`)**: used for magic-link sign-in, email verification, and team invites. When `SMTP_HOST`/`SMTP_FROM` are unset, messages are logged locally instead of sent.
- **Error tracking (`sentry` crate)**: enabled only when `SENTRY_DSN` is set (self-hosted Rustrak or Sentry SaaS).
- **KERN remote CI (`RUNWAY_KERN_URL` / `kern_credential`)**: optional remote build offload. Local Docker builds work without it.
- **Outbound hooks**: `team_webhook`, `project_webhook`, `ACCESS_DENIED_WEBHOOK`, `BILLING_WEBHOOK_URL` (only called when configured).

## 3. Database and Persistence

- **PostgreSQL 17 (`postgres:17-alpine`)**: the single datastore backing relational state, `SKIP LOCKED` job queue, KV store (`kv_entry`), RUM (`rum_event`), analytics (`analytics_event`), container resource samples (`deployment_metric`), audit logs, and AES-256-GCM encrypted secrets. No Redis, RabbitMQ, Loki, or ClickHouse.
- **Local host filesystem (`DATA_DIR` / `HOST_DATA_DIR`)**: Traefik dynamic YAML configs, deployment build/runtime logs, retained source tarballs, avatars, static site outputs, managed blob payloads, and team storage bind mounts.
- **Docker daemon volumes and networks**: `runway-db`, per-project dependency/build caches (`runway-cache-*`, `runway-bcache-*`), per-deployment edge networks (`runway_edge_*`), and per-team workspace networks (`runway_ws_*`).

## 4. Beyond the Platform (Build, CI/CD, Distribution, Ops)

- **Container build base images (`Dockerfile`)**: `node:22-bookworm-slim`, `rust:1-bookworm`, `debian:bookworm-slim`, plus Debian `apt` repositories.
- **Executor node bootstrap (`scripts/node-install.sh`)**: fetches `https://get.docker.com` only if Docker is not already installed on the target host.
- **Distribution and auto-update (`scripts/update.sh`, VPS autoupdate cron)**: pulls prebuilt images from `ghcr.io/dvorinka/runway` and binaries from GitHub Releases (`github.com/Dvorinka/runway`). Building from source eliminates this dependency.
- **CI and supply-chain scanning (`.github/workflows/`)**: GitHub Actions, KERN CI runners, Trivy (`v0.76.2`), OSV-Scanner (`v2.7.1`), Gitleaks (`v8.30.1`), HEXU (`https://hexu.tdvorak.dev`), and Mira PR reviewer.
- **Compile-time registries**: `crates.io` (Cargo), `registry.npmjs.org` (pnpm), and user-project package registries during app builds.

## Live Inspection

Superadmins can inspect live dependency status, database/Docker latency,
and remaining `ghcr.io/devpushhq` runner counts at any time via:

- **Dashboard**: `Settings -> Instance -> Airspace & Dependencies`
- **REST**: `GET /api/v1/admin/dependencies`
- **CLI**: `runway doctor --deps` (or `runway deps --json`)
- **MCP**: `get_platform_dependencies`
