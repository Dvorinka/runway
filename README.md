<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <img src="docs/assets/logo-light.svg" alt="Runway" height="72">
</picture>

**Push to git. Live on your own server.**

</div>

Runway is an open-source, self-hosted alternative to Vercel. Connect a repository and every push is built, gets its own URL, and goes live over HTTPS on your own machine. All it needs is a server with Docker.

[Install](#install) · [Showcase](#showcase) · [Capabilities](#capabilities) · [Architecture](#architecture) · [External dependencies](#external-dependencies) · [CLI](#from-the-terminal) · [Agents](#from-an-agent) · [CLI docs](docs/cli.md) · [MCP docs](docs/mcp.md) · [API coverage](docs/api-coverage.md) · [Docs](docs/README.md) · [Roadmap](ROADMAP.md) · [Releases](https://github.com/Dvorinka/runway/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-hero-dark.webp">
  <img src="docs/assets/showcase-hero-light.webp" alt="Runway showcase: brand mark, headline Push to git. Live on your own server, the Projects page with a deploying card, a failed build and live site previews, and the same projects list on a 390 px phone">
</picture>

## Showcase

Every panel below is captured from the built dashboard in dark and light themes, then composed offline in Runway's own tokens and bundled Host Grotesk and JetBrains Mono. Regenerate them with `scripts/showcase/render.sh` against a seeded instance.

| Panel | What it covers |
| --- | --- |
| Hero (above) | Brand mark, headline, Projects home with a deploying card, a failed build and live site previews, plus the 390 px phone layout |
| Deployment compare | CompareStage live versus preview, StageTrack build timeline, Build and Runtime logs, Promote and rollback actions, and an in-progress deployment |
| Deployments and activity | Filterable deployment list, 7-day timeline, and the activity log |
| Observe | Project overview, built-in analytics, Core Web Vitals and runtime logs |
| Configure | Domains, services, environment variables, redirects, HTTP cron and webhooks |
| Workspace | Teams and members, usage, notifications, API keys, Git providers, storage, runners, KERN executor and docs |
| Entry and phone | Sign-in, public status page, command palette, and the 390 px phone layouts |
| Architecture (below) | Single Rust binary, Postgres state and queue, Docker or KERN executor, Traefik edge and `/_runway/*` service plane |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-deployment-compare-dark.webp">
  <img src="docs/assets/showcase-deployment-compare-light.webp" alt="Deployment compare showcase: the live site on the left, the new preview on the right, a slanted runway slider between them, the build stage bar, Build and Runtime logs, Promote to production and the deployment actions menu, beside a deploying docs build">
</picture>

**Deployment compare.** Hold a new version against production with the slanted `CompareStage` slider. Each stage of the run is a leaning segment to scale; clicking one opens its logs, and the menu rolls back or promotes a deployment. The deploying card on the right shows the in-progress `StageTrack`, live log tail and public details switch.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-deployments-timeline-dark.webp">
  <img src="docs/assets/showcase-deployments-timeline-light.webp" alt="Deployments and activity showcase: filterable deployment list with Ready, Deploying and Inactive rows, a seven day TrafficStrip timeline, and the Activity audit log">
</picture>

**Deployments and activity.** The list filters by status, project and environment in the URL. Timeline shows the same deployments as lamps on project lanes across seven days, and Activity groups who changed what by day with CSV export.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-project-observe-dark.webp">
  <img src="docs/assets/showcase-project-observe-light.webp" alt="Project observe showcase: project overview with production facts against the live site, privacy first analytics chart with top pages and referrers, Core Web Vitals speed insights, and merged runtime logs">
</picture>

**Observe.** Project Overview holds production facts beside the live site with the same runway split as the cards. Built-in analytics stores no cookies or raw IP addresses, Speed Insights reports Core Web Vitals from visitors, and Logs merges the recent deployments' output.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-project-configure-dark.webp">
  <img src="docs/assets/showcase-project-configure-light.webp" alt="Project configure showcase: Domains with a Cloudflare assignment action, Services blob and KV storage, encrypted Environment variables, Redirects, HTTP Cron jobs and signed Webhooks">
</picture>

**Configure.** Domains verify DNS, assign through Cloudflare or serve Let's Encrypt certificates; Services turns on KV and blob primitives under `/_runway`; Postgres, MongoDB and Redis run from team storage. Environment variables stay encrypted at rest, and redirects, HTTP cron and signed webhooks run beside the site.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-workspace-ops-dark.webp">
  <img src="docs/assets/showcase-workspace-ops-light.webp" alt="Workspace operations showcase: team members and invites, usage totals and chart, notifications, scoped API keys and Git providers, team storage, Cloudflare tunnel, KERN executor, remote Docker nodes, documentation and teams">
</picture>

**Workspace.** Team members, roles and invites sit beside usage, notifications and instance settings. Scoped API keys, Git providers, remote Docker nodes over mTLS, the KERN executor, Cloudflare tunnel status and the bundled documentation are all in the same shell.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-entry-mobile-dark.webp">
  <img src="docs/assets/showcase-entry-mobile-light.webp" alt="Entry and mobile showcase: sign in page with the orange runway split, public status page with uptime by environment, command palette over Projects, and three 390 px phone screens for Projects, Deployment compare and Project tabs">
</picture>

**Entry and phone.** The sign-in split, public status page and `Ctrl` or `Cmd` + `K` command palette use the same shell as the dashboard. On 390 px screens the cards keep their runway, the compare slider stays draggable, and project tabs scroll in a strip.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/social-preview.png">
  <img src="docs/assets/social-preview.png" alt="Runway social preview card: Push to git. Live on your own server." width="640">
</picture>

**Social preview.** The 1280 x 640 card used for GitHub and shared links.

## Install

You need Docker with the Compose plugin, `curl`, `openssl` and `tar`.

```bash
curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/install.sh | bash
```

This installs into `./runway`, generates the secrets and starts the stack. Open `http://runway.localhost` and create the first account, which becomes the admin.

To deploy from GitHub, open **Settings > GitHub App** and register the app with one click. Custom domains, tunnels and upgrades are covered in [self-hosting](docs/self-hosting.md).

| Your server | Use | HTTPS |
| --- | --- | --- |
| Home server, CGNAT, no public IP | Cloudflare Tunnel | Cloudflare |
| VPS with ports 80 and 443 open | Direct | Let's Encrypt |

## Capabilities

| Area | Included |
| --- | --- |
| Git providers | GitHub App or personal token, GitHub Enterprise, GitLab, Gitea, Forgejo, Bitbucket, and direct folder upload |
| Frameworks | Next.js, Astro, SvelteKit, Nuxt, Vite, static sites, `api/` functions and Dockerfiles; see [presets](docs/presets.md) |
| Previews and rollback | An HTTPS URL for every branch and pull request, preview cleanup on close, instant rollback by moving the alias |
| Domains and TLS | Let's Encrypt through Traefik or Cloudflare Tunnel and DNS assignment, preview domains, redirect rules and status page badges |
| Services and data | KV and blob storage under `/_runway`, HTTP and deploy cron, Postgres, MongoDB, Redis and volume storage per team, encrypted environment variables |
| Observe and monitor | Built-in analytics without IP addresses, Core Web Vitals from visitors, runtime logs, deployment timeline, status pages, notifications and activity log |
| Execution | Docker or BuildKit builds, preset runner build images (`runway-dep-*` app containers labelled `com.runway.role=deployment`), remote Docker nodes over mTLS, optional KERN executor per team, `runner-overrides.json` image overrides |
| Teams and access | Owner, admin and member roles, emailed invites, sign-up allowlist, scoped API keys, deploy tokens and two-factor authentication |
| Agents and automation | Task-shaped MCP server over Streamable HTTP at `/api/mcp` and stdio via `runway mcp serve`, checked-in OpenAPI at `/api/v1/openapi.json`, full `runway` CLI, Connect page with scoped keys and client configs, and embedded docs at `/docs` |

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase-architecture-dark.webp">
  <img src="docs/assets/showcase-architecture-light.webp" alt="Runway architecture diagram: Git, CLI and agents feed one Rust binary with API, worker and CLI roles; Postgres stores state and claims jobs with SELECT FOR UPDATE SKIP LOCKED; Docker or KERN builds and runs sites; Traefik serves Let's Encrypt or Cloudflare Tunnel; the service plane exposes KV, blob, HTTP cron and scoped tokens under /_runway/*">
</picture>

One Rust binary runs the API, the workers and the CLI. Postgres is the only database and also the queue: jobs are claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, so there is no Redis to run. Docker builds the site and starts the container; Traefik fronts it with Let's Encrypt certificates directly, or through a Cloudflare Tunnel when the instance sits behind CGNAT. Deployed apps reach their own instance at `/_runway/*` for KV values, blob files and signed HTTP cron.

The full design notes are in [ARCHITECTURE.md](ARCHITECTURE.md) and the service plane spec is in [docs/service-plane.md](docs/service-plane.md).

## External dependencies

Postgres and Docker are required. Optional integrations and every external contact are listed with exit paths in [docs/external-dependencies.md](docs/external-dependencies.md).

## From the terminal

```bash
runway login --server https://runway.example.com        # or --token-stdin / RUNWAY_TOKEN
runway link                                             # connect this folder to a project
runway deploy --yes --follow                            # upload, build and stream the logs
runway rollback --yes                                   # back to the previous deployment
runway env pull                                         # write .env.local
```

Install the CLI for Linux or macOS with one command:

```bash
curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/scripts/install-cli.sh | bash
```

This installs the checksum-verified binary into `~/.local/bin` (or `--prefix DIR`); `npm i -g @tdvorakdev/runway`, Homebrew and the [latest release](https://github.com/Dvorinka/runway/releases/latest) archives remain available. The same `runway` binary runs the server with `runway serve`. Full command reference and exit codes: [docs/cli.md](docs/cli.md).

## From an agent

Runway has a built-in MCP server over Streamable HTTP at `/api/mcp` and stdio via `runway mcp serve`, plus a REST API described at `/api/v1/openapi.json`. API keys are scoped to `read` by default, optionally pinned to one project, and can opt into `deploy`, `env` or `manage`. The dashboard **Connect** page creates a key, copies configs for Claude Code, Codex, Cursor, OpenCode and VS Code, and shows when each agent last connected. The generated [API coverage map](docs/api-coverage.md) tracks every operation; see [MCP reference](docs/mcp.md), [CLI reference](docs/cli.md) and [agents](docs/agents.md).

## Not included

Incremental static regeneration and edge middleware are not supported. Moving from Vercel? Read [what carries over](docs/vercel-migration.md).

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup. Report security problems [privately](SECURITY.md).

## License

[MIT](LICENSE). The deployment model builds on [devpush](https://github.com/hunvreus/devpush) by Ronan Berder.
