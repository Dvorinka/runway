# Runway CLI

The `runway` binary is both the server (`runway serve`) and the CLI for every API operation that is not a deliberate design exclusion. The generated [API coverage map](api-coverage.md) maps every route to its CLI command, MCP tool or exclusion.

## Install and sign in

```bash
curl -fsSL https://raw.githubusercontent.com/Dvorinka/runway/main/scripts/install-cli.sh | bash
runway version --json
runway login --profile work --server https://runway.example.com
runway login --profile work --server https://runway.example.com --token-stdin < key.txt
RUNWAY_TOKEN=ak_... runway project list
```

Tokens come from an interactive email/password sign-in (which mints a key), `--token-stdin`, or `RUNWAY_TOKEN` / `RUNWAY_API_KEY` / `RUNWAY_KEY`. Tokens are never accepted as command-line arguments.

Profiles live in `$XDG_CONFIG_HOME/runway/config.json` (default `~/.config/runway/config.json`), mode 0600, written atomically. Use `--profile <name>` (global flag), `RUNWAY_PROFILE`, or `runway profile use <name>` to select one server. `RUNWAY_SERVER` overrides the profile server and `RUNWAY_TOKEN` overrides the token.

```bash
runway profile list
runway profile show
runway profile use work
runway profile delete old
```

## Output, exit codes and safety

- `--json` prints the raw stable API payload on every read noun and most write nouns.
- Exit codes: `0` success, `1` usage or other error, `2` authentication/config/confirmation refused, `3` not found, `4` conflict or extra confirmation required, `5` rate limited, `6` server or network failure.
- Non-interactive runs never prompt. Interactive terminals may confirm when a command, but `--yes` is always accepted and required when piped.
- Risky actions preview first: `runway deploy --dry-run`, `runway promote` (prints the promotion diff), `runway deployment create` without `--yes`, `runway rollback` without `--yes`, and env writes without `--yes`.
- `runway doctor [--json] [--deps]` checks config, API, auth, link and optional dependency probes. `runway doctor` exits non-zero when a check fails.
- `runway completions bash|zsh|fish` prints shell completion scripts.

## Nouns and verbs

`runway <noun> <verb>` is the consistent surface. Existing top-level verbs (`deploy`, `rollback`, `promote`, `logs`, `audit`, `env`, `domains`, `cron`, `service`, `nodes`, `usage`, `deployments`, `inspect`) remain as shortcuts.

### Projects and deployments

```bash
runway project list [--json]
runway project show <id>
runway project create docs --provider upload --preset static --link
runway project update <id> --name docs --description "Docs site"
runway project delete <id> --yes
runway project bypass-secret <id>
runway project rotate-bypass-secret <id> --yes
runway project deploy-token create <id> --name ci [--environment prod]
runway project deploy-token delete <id> <token-id> --yes
runway project speed <id> --days 7
runway project analytics <id> --days 30
runway project export <id> [--out export.json]
runway project import <id> --file export.json

runway deploy --dry-run
runway deploy --yes --follow          # upload cwd, stream build logs until settled
runway deployment list [project-id] [--global]
runway deployment show [deployment-id]
runway deployment create <project-id> [--branch main] --yes
runway deployment watch [deployment-id] [--wait-seconds 60]
runway deployment trigger --project <id> [--branch main] --token-stdin
runway deployment logs [id] [--follow]
runway deployment manifest|preview|stats|metrics|og|files|diff [id]
runway deployment source [id] [--out file.tar.gz]
runway deployment redeploy [id] [--yes] [--wait] [--follow]
runway deployment cancel|skip [id] --yes
runway deployment promote [id] --environment prod [--dry-run] [--yes]
runway deployment rollback [env] [--project id] --yes
runway deployment reconcile [id] --yes
runway deployment update [id] --public-inspect true
```

`runway deploy` sends the current directory as a gzip tarball to the linked project. Point it at a monorepo root with `--root ../..` when the project's `root_directory` selects the app subtree. `--deployment <id>` re-attaches to an existing deployment without uploading.

### Environment, domains, cron, redirects, hooks and webhooks

```bash
runway env list [--json]
runway env set KEY=value --yes [--environment prod]
runway env unset KEY --yes
runway env push [.env.local] --yes
runway env pull [file] [--force]
runway env diff prod staging

runway domains list|add|verify|assign-cf|remove <host>
runway cron list
runway cron add nightly --schedule "every 6 hours" --branch main [--kind deploy]
runway cron add ping --schedule "every 5 minutes" --kind http --path /api/cron --method POST
runway cron enable|disable <id|name>
runway cron rm <id|name> --yes
runway redirect list|create|update|delete ...
runway hook list|create|delete ...
runway webhook list|create|delete [--team <team-id>] ...
runway service ls|enable|disable|rotate|objects|kv ...
```

`runway env pull` and `runway project export` contain decrypted values; treat the output as a secret. `runway service rotate` and `runway hook create` print one-time secrets; MCP intentionally refuses those actions so secrets are never returned to agents.

### Teams, storage, notifications, audit, keys, git and admin

```bash
runway team list|show|create|update|delete|usage ...
runway team member role|remove <team-id> <user-id> ...
runway team invite list|create|revoke|show|accept ...
runway team kern get|set|delete <team-id> ...
runway team cloudflare status|connect|disconnect|zones <team-id> ...
runway storage list|show|create|delete|reset|link|unlink ...
runway notification list|read [id] [--yes]
runway audit [--team id] [--action name] [--before id --at time] [--export] [--json]
runway key list|create|revoke ...
runway git connections|connect|disconnect|repos|branches|github-app|installations|installation-repos ...
runway admin allowlist|jobs|system|nodes ...
runway nodes ls|add --command|approve|rm --yes|token ls|rm --yes
runway deps [--json]
```

New API keys created with `runway key create` or the dashboard are read-only unless you pass `--scopes` / choose write scopes. `runway key create ci --project <id> --scopes read,deploy,env,manage` opts into writes explicitly.

## MCP from the CLI

```bash
runway mcp install claude     # writes .mcp.json, preserving other entries
runway mcp install claude --dry-run   # preview the diff without writing
runway mcp install claude --json      # machine-readable report only
runway mcp install codex      # merges [mcp_servers.runway] into ~/.codex/config.toml
runway mcp install cursor     # writes .cursor/mcp.json
runway mcp install opencode   # merges mcp.runway into opencode.json
runway mcp install vscode     # writes .vscode/mcp.json
runway mcp serve              # stdio bridge backed by the Runway HTTP API
```

`runway mcp serve` forwards JSON-RPC over stdio to `/api/mcp` using the active profile or `RUNWAY_SERVER` / `RUNWAY_TOKEN`, so stdio and Streamable HTTP share the exact same authentication, scopes, tools, resources and prompts. See [docs/mcp.md](mcp.md).
