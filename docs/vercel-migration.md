# Migrating from Vercel

Runway imports `vercel.json` on upload and project creation. This guide
maps each field, lists the edge cases that are not translated, and gives
a copy-paste prompt for coding agents.

## Field mapping

| `vercel.json` | Runway (`runway.json` / project config) | Notes |
|---|---|---|
| `buildCommand` | `build_command` | string or `null` |
| `installCommand` | `install_command` | |
| `outputDirectory` | `output_directory` | static publish dir |
| `framework` | `preset` | detected from files when omitted |
| `redirects[]` (`source`, `destination`, `permanent`/`statusCode`) | `redirects[]` | static output via SWS config; path regex rules on routers |
| `rewrites[]` | `rewrites[]` | SPA fallback via `spa_fallback` / page fallback |
| `headers[]` | `headers[]` | static output headers; dynamic custom headers via edge config |
| `functions` / `runtime: "edge"` | `api/*` functions shim | `(req,res)` and Web `Request`/`Response` handlers both work on Node globals |
| `cleanUrls` / `trailingSlash` | not translated | configure in your framework/router |

Import happens automatically at the archive root for upload deploys and
is reported in the upload response (`vercel_import`); `runway deploy
--dry-run` shows the resolved config before deploying.

## Edge cases

- **Edge middleware** (`middleware.ts`) and ISR are not supported. Static
  SSR projects (Next.js) run their own Node server; static projects use
  SWS + `api/` handlers.
- **Build settings** in the Vercel dashboard are not in `vercel.json`:
  set env vars with `runway env set KEY=VALUE` and settings via
  `runway.json` or project config.
- **Ignore build step**: translate `deployment_rules.paths` /
  `ignored_authors` / `deploy_branches`, or `runway.json` paths.
- **Secrets**: pull from Vercel into `.env.local`, then `runway env push`
  or `runway env set`; never commit `.env`.
- **Custom domains**: add with `runway domains add <host>` then point DNS
  (or `runway domains assign-cf <host>` for Cloudflare tunnels).
- **Project root monorepos**: `root_directory` selects the app subtree;
  `runway deploy --root <repo-root>` packs the repo root from inside it.
- **Serverless limits**: Runway functions share one Node dispatcher per
  deployment (no per-function isolation yet — see
  `docs/adr-function-isolation.md`).

## Copy-paste migration prompt

Use this with an agent that has the `runway` CLI installed and `runway
login` already done:

```text
Migrate this repository from Vercel to Runway.
1. Read vercel.json and map build/install/output/framework/redirects/
   rewrites/headers into runway.json (or keep vercel.json — Runway imports
   it on upload). Report anything that cannot be mapped (middleware.ts,
   ISR, edge runtime details).
2. Ensure secrets live in .env.local (gitignored); list required env
   keys and run: runway env set KEY=VALUE for each.
3. If this is a monorepo, set config root_directory and deploy with
   `runway deploy --root <repo-root> --dry-run --json` first; verify the
   resolved plan, then run `runway deploy --yes --follow`.
4. Run `runway inspect --usage --json` and fetch the deployment URL to
   confirm a 200. If the site is frame-blocked, note that Runway previews
   still embed it via the preview-frame route.
5. Report the deployment id, URL, mapped fields, and any unmapped items.
```
