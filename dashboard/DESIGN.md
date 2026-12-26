---
name: Runway Dashboard
description: The runway from the mark divides everything. Warm charcoal, solid cards, one orange, and colour that always means status.
colors:
  light: { canvas: "#ecebe7", surface: "#fcfcfa", raised: "#e3e2dd", rule: "#dcdbd5", ink: "#161614", muted: "#55544d", faint: "#64635b", intent-ink: "#a83000", go: "#0e6f47", stop: "#bc2116", hold: "#835000", taxi: "#2154bd" }
  dark: { canvas: "#090908", surface: "#151513", raised: "#20201d", rule: "#272724", ink: "#f4f3ef", muted: "#a8a79f", faint: "#918f87", intent-ink: "#ff8a55", go: "#5fcf9a", stop: "#ff7168", hold: "#f2b24a", taxi: "#8bb2ff" }
  intent: "#ff4d00"
typography:
  family: "Host Grotesk Variable"
  mono: "JetBrains Mono Variable"
  title: { size: "28px, 25px on a phone", class: ".page-title" }
  figure: { class: ".figure", use: "numbers that are the point of the block" }
  body: { size: "14px" }
  label: { size: "13px", case: "sentence" }
rounded: { chip: "6px", control: "9px", card: "12px", panel: "14px" }
---

# Design system: Runway dashboard

The values live in `src/index.css`. This file says what they are for.

## Principles

1. **The runway divides.** The slanted gap in the mark is the one shape that
   is ours. It parts words from the site they describe, and one release from
   the next. Nothing else on a screen leans.
2. **Show the site.** People deploy websites, so the website is on the card.
   It is the real page, never a drawing of one.
3. **Orange moves.** Orange is what is moving, or the action that starts it.
4. **One thing, one place.** A fact, a control or a deploy in progress shows
   up once on a screen.
5. **Plain words.** Say what happened and what to do next.

## The mark

A disc cut by a runway leaving at an angle: `MARK` in `components/brand.tsx`,
always `#ff4d00`. The runway is whatever is behind it. The wordmark is
lowercase "runway" in Host Grotesk, weight 650. Files:
`public/{favicon,runway-mark,runway-mark-white,runway-logo}.svg` and
`docs/assets/logo-{light,dark}.svg`.

## The runway

It leans 18.9 degrees: 0.3424 across for each unit up. The CSS is `.split`.

| Where | Component | Left | Right |
|---|---|---|---|
| Project card, wide card, failed card | `RunwaySplit` | What last happened | The live site, or the error |
| Project overview | `RunwaySplit` | Facts about production | The live site |
| Deployment | `CompareStage` | What production serves | This deployment |
| Sign-in, invite, 404 | `.split` | The form or the message | Orange, or nothing |

- Dashes run along the gap (`.runway-live`) only while that project deploys.
  At rest it is empty. Pointing at a card shows still dashes.
- `CompareStage` is a slider: drag, click, or the arrow keys. It rolls from
  the edge to the middle once, which is how you learn that it moves. It shows
  only when both releases can be reached; if not, the site gets a plain
  preview in the side column.
- Bars that show progress have the same slanted ends (`.lean`): `StageBar`,
  `StageTrack` and the stages on the wide card.

## Pictures of sites

`SiteThumb` is the page in a scaled frame, loaded when it comes into view.
Scripts are off on cards, so a look at the dashboard is not counted as a
visit. Vite and Angular projects draw nothing without them and keep theirs.
It cannot be focused or clicked. When a site cannot be framed, say so in
words with its status code.

## Colour

| Status | Token | Means |
|---|---|---|
| Green | `go` | Ready and serving |
| Red | `stop` | Failed, crashed |
| Amber | `hold` | Needs a look: unhealthy, missing, paused |
| Blue | `taxi` | Queued |
| Orange | `intent` | Moving, or the action that starts it |
| Grey | `lamp-off` | Inactive: replaced, or stopped on purpose |

- `Lamp` draws a different sign for each status (check, cross, exclamation
  mark, clock, spinner, dash), so it is never colour alone. It has a word
  next to it or in its label.
- One orange button per screen at most: Deploy, New project, Promote, Sign
  in. Every other primary button is ink.
- Text on orange is near-black, not white.
- Charts are ink and grey. Red marks failures and nothing else.
- Projects have one flat tint from their id (`lib/livery.ts`), on their
  avatar only. Projects and teams are rounded squares, people are circles.

## Type

Host Grotesk for everything, JetBrains Mono for evidence: hashes, paths,
logs, commands. Sentence case. No uppercase labels, no letterspacing, no em
dashes, no middle dots between facts: use a comma or a new line.

## Surfaces

**Canvas**, then solid cards (`.surface`) that are a step lighter and have no
outline. `.surface-lift` adds a ring on hover. Inputs have a ring, because
they are empty. Only layers that float (menus, palette, drawer) have a
shadow. `.surface-danger` rings anything that cannot be undone. No gradients,
no blur, no glow.

## Shell

- **Rail**, 240px, or 60px collapsed (`[`), on the canvas itself. Find, main
  nav, sites, then the deploy in progress, the server (admins, outside a
  project), Notifications, Settings and the account menu.
- **Inside a project** the rail holds a project switcher and that project's
  pages in three groups: main, Observe, Configure.
- **Page** is 1160px at most. `PageHeader` is a title, one line if it adds
  something, and actions on the right.
- **Phone**: a top bar and a drawer. Project pages become a scrolling strip.
  Cards keep their runway; the overview stacks the site above its facts.

## Pages

- **Projects** is home. The wide card is what is deploying now, or what moved
  last. Failures come next, with the error where the site would be. Then the
  rest by latest activity. A list is one click away.
- **Deployment**: the compare stage, then one card with the run and its log,
  and facts on the right. The run (`StageTrack`) is to scale: each stage
  opens its log, and the slanted mark takes the log back to any line.
- **Deployments**: filters live in the URL. Timeline (`TrafficStrip`) is the
  same list on seven days of time.
- **Settings** (account, team, project) share `SettingsShell`: a text index
  that follows the scroll, one column of cards, destructive actions last and
  behind a typed confirmation.
- **Site toolbar** (`crates/api/src/assets/toolbar.{js,css}`) repeats the
  dark tokens by hand. It sits on somebody else's page, so it loads no font.

## Icons

Runway draws its own (`components/icons.tsx`): 24px grid, 1.6 stroke, round
caps. No icon tiles, no icon beside a heading.

## Motion

Something moves while something is happening, or because you moved it. The
dashes and `.centerline` run during a deploy, `.beacon` marks a live lamp.
Presses scale to 0.96. Reduced motion stops all of it and keeps the final
state.

## Before a UI change ships

1. Does every status have a word?
2. Is orange only on movement or the action that starts it?
3. Does anything lean that is not a runway or a progress bar?
4. 1440 and 390 wide, light and dark, no sideways scroll, text at 4.5:1.
5. Could a block, border, icon or sentence go without losing anything?
