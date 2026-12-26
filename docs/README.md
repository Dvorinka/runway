# Runway Docs

Self-hosted deployment platform — one binary for API, workers, and CLI;
Postgres is the only queue; Traefik does edge routing.

## Guides

- [Self-hosting](self-hosting.md) — install, env vars, Cloudflare tunnels, upgrades
- [Framework presets](presets.md) — detection matrix, runners, overrides
- [`runway.json` reference](runway-json.md) — per-repo config and project settings
- [CLI reference](cli.md) - noun/verb commands, profiles, exit codes, MCP install
- [MCP reference](mcp.md) - 31 task-shaped tools, resources, prompts, safety
- [API coverage](api-coverage.md) - every HTTP operation mapped to CLI, MCP or exclusion
- [Agents: CLI, API keys, MCP](agents.md) - automation surface
- [Agent continuation playbook](agents/playbook.md) — Task Cards `T-01`..`T-10` for finishing the roadmap
- [Managed app services](service-plane.md) — `/_runway/*` KV and Blob spec (Bet 8)
- [Limits and defaults](limits.md) — upload, service-plane, retention, opt-in quotas
- [Migrating from Vercel](vercel-migration.md) — `vercel.json` mapping and agent prompt
- [WebMCP recipe](webmcp.md) — exposing `api/` handlers as browser-agent tools
- [ADR: function isolation](adr-function-isolation.md) — proposed per-function runtime design
- [External dependencies](external-dependencies.md) — frontend, backend, database, and build/ops dependency audit with exit paths
- [User docs](user/README.md) — shipped behavior, user POV
- [Landing changes](agents/landing.md) — verify + PR workflow

Machine-readable docs are served by the instance: `/llms.txt`,
`/llms-full.txt` (every doc concatenated), and `/docs.json` (page index
plus heading anchors). `GET /api/v1/openapi.json` documents the REST
surface.

## Quickstart

```bash
curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/install.sh | bash
```

then `runway login`, `runway link`, `runway deploy --yes --follow` from any repo, or connect an agent from the dashboard Connect page.
