---
name: Runway Dashboard
description: Lamp. Neutral greys, one orange, and colour that always means status.
colors:
  light: { canvas: "#f8f8f7", page: "#ffffff", raised: "#f5f5f4", rule: "#e9e9e7", ink: "#161615", muted: "#5e5e5a", faint: "#6d6d68", intent-ink: "#b83600", go: "#0a7340", stop: "#c02733", hold: "#955800", taxi: "#1f5cd6" }
  dark: { canvas: "#0c0c0b", page: "#121211", surface: "#151514", raised: "#212120", rule: "#252523", ink: "#efefed", muted: "#a3a39e", faint: "#8a8a85", intent-ink: "#ff7a3d", go: "#3ddc8b", stop: "#ff5c63", hold: "#f7b53a", taxi: "#6b9fff" }
  intent: "#ff4d00"
typography:
  family: "Onest Variable"
  mono: "JetBrains Mono Variable"
  title: { size: "24px", class: ".page-title" }
  figure: { class: ".figure", use: "numbers that are the point of the block" }
  body: { size: "14px" }
  label: { size: "12-13px", case: "sentence" }
rounded: { chip: "5px", control: "8px", card: "10px", panel: "12px" }
---

# Design system: Runway dashboard ("Lamp")

The values live in `src/index.css`. This file says what they are for.

## Principles

1. **The page is the surface.** Content sits on the page. A card is an
   outline around things that belong together, not a layer for decoration.
2. **Colour means status.** If nothing is wrong or moving, a screen is grey.
3. **One thing, one place.** A fact, a control or a deploy in progress shows
   up once on a screen.
4. **Plain words.** Say what happened and what to do next.

## The mark

A lit disc cut by a runway leaving at an angle. One geometry at every size:
`MARK` in `components/brand.tsx`. It is always `#ff4d00`; the runway is
whatever is behind it. The wordmark is lowercase "runway" in Onest, weight
680. Files: `public/{favicon,runway-mark,runway-mark-white,runway-logo}.svg`
and `docs/assets/logo-{light,dark}.svg`.

Sign-in shows the mark at full size with traffic on the runway. It is the
only ambient motion in the product.

## Colour

| Lamp | Token | Means |
|---|---|---|
| Green | `go` | Ready and serving |
| Red | `stop` | Failed, crashed |
| Amber | `hold` | Needs a look: unhealthy, missing, paused |
| Blue | `taxi` | Queued |
| Orange | `intent` | Moving, or the action that starts it |
| Off | `lamp-off` | Inactive: replaced, or stopped on purpose |

- A lamp always sits next to a word (`StatusLabel`) or carries one in its
  label and tooltip.
- Orange is never health. One orange button per screen at most: Deploy, New
  project, Sign in. Every other primary button is ink.
- Charts are ink and grey. Red marks failures and nothing else.
- Lamps in the rail appear only when a project is failing or moving.
- Projects have one flat hue from their id (`lib/livery.ts`), used on their
  avatar only. Projects and teams are rounded squares, people are circles.

## Type

Onest for everything. JetBrains Mono for evidence: hashes, hosts in tables,
paths, logs, commands. Sentence case. No uppercase eyebrows, no letterspaced
labels, no em dashes.

## Shape

Two planes: **canvas** (the rail) and **page**. `.surface` is a 1px ring with
no shadow; `.surface-lift` darkens it on hover. Only floating layers (menus,
palette, drawer) have a shadow. `.surface-danger` is a red ring around
anything that cannot be undone. Logs (`.terminal`) are dark in both themes.

## Shell

- **Rail**, 244px, or 60px collapsed (`[`). Find, main nav, projects, then
  the deploy in progress, Notifications, Settings and the account menu.
  Teams, docs, shortcuts and theme live in the account menu.
- **Inside a project** the rail holds a project switcher and that project's
  pages in three groups: main, Observe, Configure.
- **Page frame** (`Page`): 1120px at most. `PageHeader` is a title, one line
  if it adds something, and actions on the right.
- **Phone**: a top bar and a drawer. Project pages become a scrolling strip.

## Pages

- **Projects** is home. A list by default, a grid on request. Problems come
  first in one "Needs a look" line. `HistoryBars` shows recent deployments:
  height is build time, red is a failure, orange is running.
- **Project overview**: what is in production, its preview and facts, then
  30-day figures and previews.
- **Deployment**: title and status, `StageTrack` (five segments, each opens
  its logs), logs as the main column, facts on the right.
- **Deployments**: filters live in the URL. Timeline (`TrafficStrip`) is the
  same list on seven days of time.
- **Settings** (account, team, project) share `SettingsShell`: a text index
  that follows the scroll, one column of cards, destructive actions last and
  behind a typed confirmation.

## Icons

Runway draws its own (`components/icons.tsx`): 24px grid, 1.6 stroke, round
caps. No icon tiles, no icon beside a heading.

## Motion

Something moves only while something is happening: `.centerline` while a stage
runs, `.beacon` on a live lamp. Presses scale to 0.96. Reduced motion stops
all of it and keeps the final state.

## Before a UI change ships

1. Does every lamp have a word next to it?
2. Is orange only on movement or the action that starts it?
3. 1440 and 390 wide, light and dark, no sideways scroll, text at 4.5:1.
4. Could a block, border, icon or sentence go without losing anything?
