# AI Agent Guidelines for Runway

Ground-up Rust rewrite of the devpush deployment platform. The Python
codebase at `~/Desktop/PROG+HTML/devpush` is the **reference
implementation and spec** — when porting behavior, read it; don't
redesign from memory.

- `DESIGN.md` — numbered platform bets. Name each bet a change touches
  in the PR body; crossing a flag is argued there first.
- `CONTEXT.md` — canonical terms; use them, not synonyms.
- `dashboard/DESIGN.md` — dashboard design system. UI changes follow it.
- `docs/agents/playbook.md` — step-by-step agent continuation guide and
  Task Cards (`T-01`..`T-10`) for every remaining roadmap item.
- `docs/service-plane.md` — managed app services spec (`/_runway/*`, Bet 8).
- `scripts/verify/up.sh` runs a seeded, sign-in-able dashboard for this
  checkout. Verify UI changes in a browser with the `verify-dashboard`
  skill. `RESTRUCTURE.md` — the Ployz-parity plan and its phases.

## Principles

1. **Single binary.** API, workers, and CLI ship in `runway`. Workers are
   tokio tasks, not separate processes.
2. **Postgres is the queue.** `SELECT ... FOR UPDATE SKIP LOCKED`. Do not
   add Redis or another broker.
3. **Stdlib/established crates first.** No speculative abstractions, no
   framework-in-framework. Match dependency choices already in the
   workspace `Cargo.toml`.
4. **Port, don't redesign.** Schema, deployment lifecycle
   (`prepare → deploy → finalize → completed`), alias semantics, network
   topology, and edge cases mirror devpush unless a documented reason
   exists.
5. **Frontend-first product.** When two designs are equal, pick the one
   that serves static/SSR frontend deploys better.

## Conventions

- Rust 2021, `rustfmt` + `clippy` clean. `cargo fmt`, `cargo clippy -- -D warnings`, `cargo test` before pushing.
- Errors: `thiserror` in libs (`runway-core::Error`), `anyhow` at the edges (CLI, handlers).
- Async: tokio everywhere; no blocking calls in async paths (`tokio::fs`, `spawn_blocking` when needed).
- DB: sqlx with migrations in `migrations/` — numbered, idempotent, never edit applied migrations (currently `0001..0029`; next is `0030`).
- Secrets: encrypted at rest (see devpush `get_fernet` pattern — design the Rust equivalent), never logged, never committed.
- Traefik configs: write atomically (temp + rename), as in `runway-core::traefik`. Keep explicit rule priorities above `router-assets-*` `PathRegexp` rules (`/_runway/toolbar` 250, `/_runway/` and `/_runway-rum` 240, `?_runway_preview=` 200).
- Types: prefer typed fields over loosely-typed `serde_json::Value` config bags, but project/deployment `config` stays a JSON map (parity with devpush semantics).

## Repo layout

- `crates/core` — settings, db, docker, traefik, cloudflare, models, detection
- `crates/api` — axum router: REST, webhooks, SSE, MCP, SPA host
- `crates/worker` — deploy pipeline, monitor, cron, reconcile
- `crates/cli` — the `runway` binary (serve + user CLI)
- `migrations/` — sqlx migrations
- `dashboard/` — React dashboard

## Verification

- `cargo check && cargo clippy --workspace -- -D warnings && cargo test`
- `sqlx migrate run` against a local Postgres before touching migration code paths.
- Deploy-flow changes: verify against the devpush behavior, then a real container build.

## Hard rules

- No commits of secrets or `.env`.
- No new top-level dependencies without checking the workspace first.
- Don't rename existing types/functions without asking.
- Git: conventional commits (`feat(api): …`, `fix(worker): …`), PRs to `main`.
