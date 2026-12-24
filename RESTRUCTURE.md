# Runway × Ployz — restructure plan

Runway positioned as the frontend-deployment half of the pair: Ployz runs
your services (Railway-shaped), Runway ships your frontends (Vercel-shaped).
Same conventions, same workflow, same UI discipline — different domain.

## What Ployz does that Runway should adopt

| Ployz convention | Purpose | Runway status |
|---|---|---|
| `core/DESIGN.md` numbered **bets** | Every non-obvious architectural choice named once; PRs reference the bet they touch | ✅ added — `DESIGN.md` |
| `CONTEXT.md` **glossary** | Canonical terms; no synonyms across code, docs, UI | ✅ added — `CONTEXT.md` |
| `dashboard/DESIGN.md` **design system** | North Star, token table, named rules ("Visible Intent", "Semantic Honesty"), per-component contracts | ✅ added — `dashboard/DESIGN.md` |
| `docs/user/` shipped-behavior docs | Docs describe what *shipped*, not intent; updated in the same PR | 📋 phase 2 |
| `scripts/verify/up.sh` **seeded harness** | One command → running, signed-in, seeded dashboard for browser verification | ✅ added — `scripts/verify/up.sh` |
| `.agents/skills/` verify + landing skills | Agents prove changes on the real artifact | ✅ added — `.agents/skills/verify-dashboard/` |
| `docs/agents/landing.md` PR workflow | How PRs get verified and landed | 📋 phase 2 |
| Two-tier naming (`core/` ↔ `dashboard/`) | Product halves are legible from the root | ✅ done — `web/` → `dashboard/` |

Already matching Ployz discipline: `AGENTS.md` principles-as-rules,
conventional commits, CLI/API/MCP as one contract (`ak_` keys, OpenAPI,
`/api/mcp`), health checks reporting *observed* state (Ployz's "evidence
over claims" bet, already shipped), Postgres as the only queue.

## UI direction — "same UI as Ployz, positioned like Vercel"

Decision recorded in `dashboard/DESIGN.md`; the summary:

- **Adopt Ployz's rulebook wholesale** — Neutral Action, Visible Intent,
  Semantic Honesty, Structured Flatness, Product Scale, Evidence Type.
- **Keep Runway's register**: dark-only product UI (like Vercel's
  dashboard), `#ff4d00` brand orange taking the role Ployz's pink takes —
  the single chromatic signal for staged intent and focus. Logo untouched.
- **Adopt Vercel's shell**: left sidebar with grouped nav + section
  chevrons, team-switcher chip top-left, `⌘K`/`F` command palette entry in
  the rail, breadcrumb bar under the header, centered empty states
  (icon-in-rounded-box + heading + muted subtext + action rows).
  Reference: `vercel-screenshots/01-dashboard.png`.
- **Adopt Ployz's vocabulary** where domains overlap: Deployment states
  are evidence words; config diffs are the same "staged" treatment
  Runway's env editor already gestures at.

## Phases

**Phase 1 — conventions (this commit).** `DESIGN.md`, `CONTEXT.md`,
`dashboard/DESIGN.md`, `scripts/verify/up.sh`, `.agents/skills/verify-dashboard/`.
Zero code movement.

✅ **Phase 2 — layout (done).** `web/` → `dashboard/`; `docs/user/` seeded from
README behavior sections; `docs/agents/landing.md` written; Dockerfile,
`compose/*.yml`, `install.sh`, CI, and `AGENTS.md` path pointers updated
in one commit. ~6 touchpoints, mechanical.

**Phase 3 — shell + tokens (done, Airfield PR #150).** `index.css`
and `Layout.tsx` migrated to the Airfield design system (`dashboard/DESIGN.md`)
with Night/Day themes, collapsible rail, livery, and `SettingsShell`.

**Phase 4 — workflow parity (done, Airfield PR #150).** Deployment
detail uses `FlightPath`, `LivePreview`, `⌘K` palette, and `g` chords.

Not doing: renaming crates or the REST surface (parity with devpush is a
bet, churn for aesthetics isn't), touching the logo.

## Project-scope rail swap (shipped in Airfield PR #150)

Implemented in `dashboard/src/components/Layout.tsx` (`ProjectRailNav`):
inside `/projects/:id` and `/deployments/:id`, the rail swaps to
"All projects", a project switcher popover, and grouped project tabs
while the horizontal tab strip remains on mobile (`< lg`).
