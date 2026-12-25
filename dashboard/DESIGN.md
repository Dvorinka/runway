---
name: Runway Dashboard
description: Lamp. Flat asphalt greys, one orange, and a runway that widens toward now.
colors:
  night:
    canvas: "#0f0f0e"
    panel: "#161615"
    surface: "#1d1d1c"
    raised: "#282827"
    rule: "#2b2b29"
    ink: "#efefed"
    muted: "#a3a39e"
    intent-ink: "#ff7a3d"
    go: "#3ddc8b"
    stop: "#ff5c63"
    hold: "#f7b53a"
    taxi: "#6b9fff"
  day:
    canvas: "#e9e9e8"
    panel: "#f6f6f5"
    surface: "#ffffff"
    ink: "#171716"
    intent-ink: "#b83600"
    go: "#0a7340"
    stop: "#c02733"
    hold: "#955800"
    taxi: "#1f5cd6"
  intent: "#ff4d00"
  livery: "oklch(0.52 0.14 hue), hue in 185/215/250/280/310/340"
  terminal: "#121211 (always dark)"
typography:
  family: "Ubuntu Sans Variable (wdth 75-100), the wordmark's family"
  mono: "Ubuntu Sans Mono Variable"
  designator: { width: "75%", weight: 760, use: "figures and big numerals" }
  title: { width: "87.5%", weight: 700, size: "28px page, 26-30px deployment" }
  body: { size: "13.5-14px" }
  label: { size: "12-12.5px", case: "sentence" }
rounded: { chip: "4px", control: "7px", card: "10px", panel: "14px" }
---

# Design System: Runway Dashboard ("Lamp")

## North star

The mark is two shapes: a lit lamp (a flat orange disc) and a runway cut
out of it, narrowing toward the horizon. Everything drawn in the dashboard
comes from those two shapes.

- **The disc is a thing with a state.** A deployment, a project, a stage.
- **The taper is time.** Far and small is the past, near and large is now.
- **Dashes are motion.** The centreline moves only while something deploys.

Everything else is flat: neutral greys, hairline rings, type. No gradients,
no glow, no dot grids, no texture behind content.

Two themes, **Night** and **Day**, switched in the account menu (Day,
System, Night). `data-theme` on `<html>` is set before first paint by
`public/theme-init.js` (external, because the instance CSP is
`script-src 'self'`).

## The mark

`RunwayMark` in `components/brand.tsx`. Always `#ff4d00`, on any
background. The default cut has one dash and is for sizes under 40px,
including the favicon; `detailed` has all three. `rolling` blinks the
centreline while something deploys. The wordmark is lowercase "runway" in
Ubuntu Sans Bold. Files: `public/runway-mark.svg`, `runway-logo.svg`,
`favicon.svg`, and `docs/assets/logo-{light,dark}.svg`.

## Colour is a lamp

| Lamp | Token | Means |
|---|---|---|
| Green | `go` | Ready and serving |
| Red | `stop` | Failed, crashed, dead |
| Amber | `hold` | Needs a look: unhealthy, missing, paused, orphaned |
| Blue | `taxi` | Queued, informational |
| Orange | `intent` | Moving: building, deploying, or the action that starts it |
| Off | `lamp-off` | Superseded or intentionally stopped |

- **Only the live thing is lit.** A superseded deployment whose container
  Runway stopped on purpose is "Stopped" with its lamp off, not amber.
- **Orange is never health.** It is the brand, the one primary action on a
  screen, and work in progress. It is never success or warning.
- **Never colour alone.** Every lamp sits next to a word (`StatusLabel`),
  or carries one in its label and tooltip where many share a line.
- **Lamps are flat.** No halo in either theme.

## Livery

Every project has one flat hue derived from its id (`lib/livery.ts`), so a
rename never repaints it. It fills the project's round avatar and, darker,
the field behind its cover. Hues stay clear of orange and of the status
colours. People are neutral circles; teams are neutral rounded squares.

## Signature visuals

- **RunwayCover** (project cards, project header): a dark runway on the
  project's colour, widening to the right. Each slot on the centreline is
  a dash, or a lamp if there was a deployment. The newest is the largest.
  On the project header (`interactive`) lamps show details on hover or
  focus and open that deployment.
- **FlightPath** (deployment page): the same runway with five even stages
  (Queued, Building, Deploying, Finalizing, Ready). Passed legs are ink,
  the active leg runs in orange, a failed stage is red, and the last lamp
  turns green when it is live. Times come from the `step` markers in the
  build log. Clicking a reached stage jumps to its logs.
- **TrafficStrip** (Overview): one hairline per project across 24 hours or
  7 days with a lamp per deployment. One still deploying draws dashes from
  its start to now. Moving across the lanes shows a shared time cursor.
- **StageBar**: four centreline dashes, each thicker than the last. Used
  in the rail and on Overview.
- **RunwayStrip** (project rows, project overview): the last N deployments
  as lamps, oldest to newest.
- **ApproachLights**: dashes lighting up one after another. The loading
  and in-progress indicator.
- **Sign-in**: a full field of orange with the runway cut out of it, the
  centreline rolling toward you. The only ambient motion in the product.
- **404**: the mark with its lamp off.
- **Figures** (Overview): four tiles (Deployments, Ready, Failed, Median
  build), each with a delta against the previous window and a small chart.
  Empty buckets are gaps, never zeros. Every chart has a hover tooltip.
- **Speed and Analytics**: Core Web Vitals gauges with 3-zone rating bars,
  a `Sparkline` trend, and ranked rows with proportional backdrops.
- **Site preview**: a sandboxed view with desktop and phone sizes. Keep
  the hostname and direct link visible so sites with their own embedding
  or sign-in rules can open in a new tab.

`.asphalt` surfaces (covers, toasts, the dependency summary) and the log
`.terminal` stay dark in Day.

## Typography

Ubuntu Sans everywhere, the family the wordmark is set in. Its width axis
does the expressive work instead of a second display face:

- `.designator` (width 75%, bold, tabular): big numerals, like the
  numbers painted on a runway threshold. Used for figures, usage totals
  and Usage.
- `.title-condensed` (87.5%): page and deployment titles.
- Ubuntu Sans Mono for evidence only: hashes, hosts, branches, durations,
  logs, commands.

Sentence case throughout. No tracked uppercase eyebrows, no middle-dot
meta strings, no arrows appended to link text.

## Icons

Runway draws its own set (`src/components/icons.tsx`); there is no icon
library. 24px grid, 1.6 stroke, round caps and joins. Most icons carry
one **lit part** (`.ic-a` fill or `.ic-as` stroke). The lit part follows `--ic-accent`,
which defaults to the icon's own colour; the rail and the settings index
set it to intent orange on the current page and on hover. The product's
nouns get airfield drawings: Deploy is a route leaving the ground, Projects a hangar, Overview the apron with one stand lit,
Activity the logbook, Notifications a beacon. Utility glyphs (arrows,
chevrons, close) stay plain. Names match the lucide icons they replaced.

## Shape and elevation

Radii carry hierarchy: chip 4, control 7, card 10, panel 14. Three
planes per theme: **canvas** (rail and gutter), **panel** (where pages
live, inset with a 14px radius on desktop), **surface** (cards on the
panel). A surface is `.surface`: a 1px hairline ring, no shadow.
`.surface-lift` darkens the ring on hover. Borders stay for structure only: dividers,
inputs, selected states. Floating layers (menus, palette, drawer) use
`shadow-float`. Press feedback is `scale(0.96)`. A card whose action
cannot be undone adds `.surface-danger`, a red ring.

## Shell

- **Rail, 252px or 64px collapsed** (`[` or the top-bar toggle; kept
  per browser in `runway-rail`), on the canvas; pages sit in an inset
  panel beside it and scroll inside it. From the top: wordmark, Find
  (`⌘K`), main nav (Overview, Projects, Deployments with an orange count
  while anything is rolling, Activity, Usage), then **Projects**: every
  project with its livery avatar and its lamp (pulsing while it
  deploys), and a `+` for a new one. The foot holds Deploying,
  Notifications, Teams, Settings and the account menu. Hovering a nav
  item shows its `g` chord. Collapsed, items are icons with a tooltip
  and lamps sit on the avatars.
- **Inside a project** the rail swaps to "All projects", a **project
  switcher** (popover with every project and its lamp, keeping the
  current tab), and project nav grouped as main (Overview, Deployments,
  Logs), Observe, Configure. Deploying shrinks to one line here.
- **Account menu**: a popover from the person at the foot of the rail:
  Account settings, Teams, Keyboard shortcuts, Documentation, the theme
  switch, Sign out, version.
- **Deploying** widget: a card in the rail while anything is
  building or deploying, with a StageBar and elapsed time per deployment.
- **Top bar** (lg+): breadcrumbs (Projects, project, deployment), the
  notifications bell (orange dot when unread) and Docs.
- **Mobile** (<lg): sticky top bar with wordmark, Find, bell and menu;
  the rail becomes a drawer. Project tabs become a horizontal strip.
- **Settings pages** (account, team, project) share `SettingsShell`: a
  sticky section index with icons that follows the scroll (pills on
  narrow screens), sections stacked in one column. Account and team
  pages open with a header card that states posture as lit chips
  (Two-factor off reads amber). Destructive actions sit last, in a
  `.surface-danger` card, behind a typed confirmation.
- **Command palette** (`⌘K`) and `g` chords (`g o`, `g p`, `g d`, `g u`,
  ...); `?` lists them. Reads live state from `TowerContext` and supports
  project actions, theme switching and sidebar toggle.
- **Toast** (`components/Toast.tsx`): bottom-right dark pill (`aria-live="polite"`) for copy, deploy and state actions.
- **Speed & transport**: in-memory SWR cache with GET deduplication and
  mutation invalidation (`lib/cache.ts`), route/tab chunk & data
  prefetching on hover (`lib/prefetch.ts`), adaptive tower polling (5s
  rolling, 20s idle), lazy project tabs, and Brotli/Gzip + immutable
  `/assets/*` caching in `runway-api` (skipping SSE streams).

## Components

- **Buttons**: ink primary (`default`), `brand` orange (`.btn-intent`,
  flat) only for Deploy and New project, `outline`, `ghost`,
  `destructive`.
- **ProjectCard**: RunwayCover on top, round avatar overlapping its
  edge, status, host, then the latest commit in an inset well.
- **Segmented**: radiogroup for view switches and filters.
- **SectionHead**: icon tile, title, one-line description, optional
  action on the right. **CardFooter** is the action band at the bottom
  of a settings card: doc link left, status and Save right. **Field**
  labels a control above it, with an optional hint below.
- **Chip**: a small lit pill (lamp plus word) for posture and roles.
- **Popover**: anchored menu for the account menu and project switcher;
  closes on outside press, Escape and navigation.
- **Notifications** and **Activity** are day-grouped feeds; each row has
  a tinted icon for its kind (ready green, failed red, crashed amber)
  with the project's livery avatar pinned to it.
- **EnvChip**: production is solid ink (the main runway); other
  environments are outlined.
- **DeploymentRow / DeploymentList**: status word with lamp, commit
  message and project, mono sha/branch/author, env chip, age and
  duration. Lists group by day.
- **Preflight**: first-run checklist with progress lamps; hidden once
  complete.
- **Disclosure**: lazily loaded panels (Link preview, Files).
- **Deploy hooks**: secret URL is shown once in an amber reveal with copy
  and a ready `curl`; afterwards only the masked form is listed.

## Copy

Name things by what people understand. Status words: Queued, Building,
Deploying, Finalizing, Ready, Failed, Canceled, plus observed states
(Unhealthy, Missing, Stopped, Crashed). Errors say what happened and what
to do. Empty states are an invitation to act.

## Checks before a UI change ships

1. Does every lamp sit next to a word, and is amber only on things that
   need a look?
2. Is orange only on intent?
3. Desktop (1440) and phone (390), Night and Day, no horizontal overflow.
4. `prefers-reduced-motion` stops every dash, the sign-in roll and the beacons.
