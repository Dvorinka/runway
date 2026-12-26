<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <img src="docs/assets/logo-light.svg" alt="Runway" height="72">
</picture>

**Push to git. Live on your own server.**

</div>

Runway is an open-source, self-hosted alternative to Vercel. Connect a repository and every push is built, gets its own URL, and goes live over HTTPS on your own machine. All it needs is a server with Docker.

[Install](#install) · [Docs](docs/README.md) · [CLI](#from-the-terminal) · [For agents](#from-an-agent) · [Roadmap](ROADMAP.md) · [Releases](https://github.com/Dvorinka/runway/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/overview-dark.webp">
  <img src="docs/assets/overview-light.webp" alt="The Runway dashboard: each project is a card with its latest commit on the left and its live site on the right, one of them deploying and one failed">
</picture>

## What it does

- **Deploys on push.** GitHub, GitLab, Gitea, Bitbucket and GitHub Enterprise. Next.js, Astro, SvelteKit, Nuxt, Vite and [many more](docs/presets.md) are detected for you; a `Dockerfile` works too.
- **Gives every branch and pull request a preview URL**, and removes it when the pull request closes.
- **Rolls back instantly** by pointing the domain at an earlier deployment.
- **Runs without a public IP.** A Cloudflare Tunnel covers home servers and CGNAT. On a normal VPS it uses Let's Encrypt.
- **Hosts the parts around the site:** `api/` functions, cron jobs, Postgres, MongoDB, Redis, key-value and file storage.
- **Shows what is happening:** live logs, visitor analytics that store no IP addresses, page speed, uptime and status pages.

Hold a new version against the live one, promote it, and see which stage of the build took the time:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/deployment-dark.webp">
  <img src="docs/assets/deployment-light.webp" alt="A deployment held against production: the live site on the left, the new version on the right, a slider between them, and the build log below">
</picture>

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

## From the terminal

```bash
runway login
runway link              # connect this folder to a project
runway deploy --follow   # upload, build and stream the logs
runway rollback          # back to the previous deployment
runway env pull          # write .env.local
```

Get the CLI from the [latest release](https://github.com/Dvorinka/runway/releases/latest) for Linux and macOS.

## From an agent

Runway has a built-in MCP server at `/api/mcp` and a REST API described at `/api/v1/openapi.json`. Both take an API key that can be limited to one project and to read, deploy, env or manage. See [agents](docs/agents.md).

## How it works

```
git push ──▶ runway ──▶ Docker builds and runs the site
                │
                ├── Postgres   data and job queue
                └── Traefik    domains and HTTPS (Let's Encrypt or Cloudflare)
```

One Rust binary runs the API, the workers and the CLI. Postgres is the only database and also the queue, so there is no Redis to run. The details are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Not included

Incremental static regeneration and edge middleware are not supported. Moving from Vercel? Read [what carries over](docs/vercel-migration.md).

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup. Report security problems [privately](SECURITY.md).

## License

[MIT](LICENSE). The deployment model builds on [devpush](https://github.com/hunvreus/devpush) by Ronan Berder.
