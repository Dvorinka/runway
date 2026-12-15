---
name: Runway Dashboard
description: Airfield. An operations lens for shipping frontends, lit the way a runway is lit.
colors:
  night:
    canvas: "#07090d"
    panel: "#0d1117"
    surface: "#12171f"
    raised: "#1a2029"
    rule: "#1e2630"
    ink: "#e8ecf1"
    muted: "#8d98a9"
    intent-ink: "#ff7a3d"
    go: "#3ddc8b"
    stop: "#ff5c63"
    hold: "#f7b53a"
    taxi: "#5b95ff"
  day:
    canvas: "#e8ebef"
    panel: "#f6f7f9"
    surface: "#ffffff"
    ink: "#0f131a"
    intent-ink: "#c43a00"
    go: "#0f9d58"
    stop: "#d4303c"
    hold: "#b26b00"
    taxi: "#2160e0"
  intent: "#ff4d00"
  asphalt: "#0a0e13 (night) / #151a22 (day)"
  livery: "oklch(0.58-0.75, 0.13-0.19, hue in 185/215/250/280/310/340)"
  terminal: "#0a0e13 (always dark)"
typography:
  family: "Ubuntu Sans Variable (wdth 75-100), the wordmark's family"
  mono: "Ubuntu Sans Mono Variable"
  designator: { width: "75%", weight: 700, use: "figures and big numerals" }
  title: { width: "87.5%", weight: 700, size: "28px page, 26-30px deployment" }
  body: { size: "13.5-14px" }
  label: { size: "12-12.5px", case: "sentence" }
rounded: { chip: "4px", control: "7px", card: "10px", panel: "14px" }
---

# Design System: Runway Dashboard ("Airfield")

## North star

**An airfield at work.** A deployment taxis in, lines up, rolls and is
airborne. The logo already draws this: a curved taxiway merging into a
runway, with an orange dot where they meet. The dashboard uses the same
geometry and the same lighting rules an airfield uses, so state reads at
a glance and nothing is lit that does not need to be.

Two themes: **Night** (blue-black asphalt) and **Day** (cool concrete),
switched in the account menu at the foot of the rail (Day, System, Night). `data-theme` on `<html>` is set
before first paint by `public/theme-init.js` (external, because the
instance CSP is `script-src 'self'`).

## Lighting is the status language

| Light | Token | Means |
|---|---|---|
| Green | `go` | Ready and serving |
| Red | `stop` | Failed, crashed, dead |
| Amber | `hold` | Needs a look: unhealthy, missing, paused, orphaned |
| Blue | `taxi` | Queued, informational |
| Orange | `intent` | In flight: building, deploying, the Deploy action |
| Off | `rule-strong` | Closed runway: superseded or intentionally stopped |

Rules:

- **Only the live thing is lit.** A superseded deployment whose container
  Runway stopped on purpose is "Stopped" with its light off, not amber.
  Amber is reserved for things a person should look at.
- **Orange means intent, never health.** It marks a deploy in progress
  and the action that starts one. It is never success or warning.
- **Never color alone.** Every lamp sits next to a word (`StatusLabel`).
- **Lamps glow at night.** `--rw-glow` is 1 in Night and inside `.asphalt`,
  0 in Day, so the same `.lamp` reads as a light or a printed dot.

## Livery

Every project is painted in one hue, the way an airline paints its fleet,
and gets a runway designator ("27L"). Both derive from the project id
(`lib/livery.ts`), so a rename never repaints it. The livery is paint, not
light: it fills avatars, cover art and the lane edge in Traffic, and never
appears as a small dot beside a status, so it cannot be read as one. Hues
stay clear of orange and of the lighting colors.

## Signature visuals

- **RunwayCover** (project cards, project header): the project's own
  runway from above at night in its livery, designator painted at the
  threshold, hold-short bars at the taxiway, touchdown zone bars, and a
  dark `RWY` telemetry stamp. The edge lights are its recent
  deployments; the taxiway is the logo's curve, and its junction burns
  orange while a deployment rolls. The approach lights run when the card
  is hovered. On the project header banner (`interactive`), edge lights
  show deployment details on hover and open that deployment on click.
- **FlightPath** (`components/viz/FlightPath.tsx`): the logo's taxiway and
  runway drawn as the deployment lifecycle on a night airfield: painted
  threshold, touchdown bars and centerline, warm edge lights, a yellow
  taxiway line. Stages sit on the route (Queued, Building, Deploying,
  Finalizing, Ready), the lit segment is done, the dashed leg is the
  active stage, a red leg is where it failed. Per-stage times come from
  the `step` markers in the build log, and clicking a reached stage jumps
  straight to its section in the log viewer.
- **TrafficStrip** (Overview): an ATC status header (`Airspace clear` or
  `N in flight`) above one asphalt lane per project across 24 hours or 7
  days, edged in the project's livery, a lamp per deployment, in-flight
  ones rolling at the threshold with a lit right edge. Moving across the
  lanes shows a synchronized cursor crosshair and timestamp readout;
  hovering or focusing a lamp opens its details.
- **Tower status** (Overview): when nothing is in flight and every
  production site is serving, the two boards collapse into one calm status
  strip so project cards sit above the fold.
- **Speed vitals & Analytics**: Speed shows five Core Web Vitals
  instrument gauges with 3-zone rating bars (`Good`, `Needs work`,
  `Poor`), a `Sparkline` trend and proportional top-path latency rows.
  Analytics pairs pageview bars with a visitors line and ranked rows
  with proportional backdrops.
- **Status board** (`/status/:slug`): asphalt hero status card with live
  lamp and per-environment uptime bars.
- **Figures** (Overview): four tiles (Deployments, Ready, Failed, Median
  build), each with a delta against the previous window and a small
  chart: stacked outcome bars for volume, sparklines for the rest. Empty
  buckets are gaps, never zeros. Every chart has a hover tooltip.
- **StageBar**: four segments for an in-flight deployment, done ones
  solid, the current one orange with a travelling sweep. Rail and
  Overview "In flight" board.
- **RunwayStrip** (project cards, project overview): the last N
  deployments as edge lights on a strip of asphalt, oldest to newest.
- **ApproachLights**: the "rabbit" sequence, the loading and in-flight
  indicator.
- **Site preview**: a sandboxed view with desktop and phone sizes on the
  project and deployment pages. Keep the hostname and direct link visible
  so sites with their own embedding or sign-in rules can open in a new tab.
- **Approach scene** (sign-in): one CSS-3D runway plane with markings,
  threshold `09R` and approach strobes rolling toward the viewer. The
  only ambient motion in the product.

Asphalt surfaces stay dark in Day too, the way a runway is dark at noon.
So does the log terminal (`.terminal`): logs are read at night.

## Typography

Ubuntu Sans everywhere, the family the wordmark is set in. Its width axis
does the expressive work instead of a second display face:

- `.designator` (width 75%, bold, tabular): big numerals, like the
  numbers painted on a runway threshold. Used for figures, usage totals
  and the 404.
- `.title-condensed` (87.5%): page and deployment titles.
- Ubuntu Sans Mono for evidence only: hashes, hosts, branches, durations,
  logs, commands.

Sentence case throughout. No tracked uppercase eyebrows, no middle-dot
meta strings, no arrows appended to link text.

## Icons

Runway draws its own set (`src/components/icons.tsx`); there is no icon
library. 24px grid, 1.6 stroke, round caps and joins. Most icons carry
one **lit part** (`.ic-a` fill or `.ic-as` stroke), the way the logo
carries its orange junction dot. The lit part follows `--ic-accent`,
which defaults to the icon's own colour; the rail and the settings index
set it to intent orange on the current page and on hover. The product's
nouns get airfield drawings: Deploy is the logo's route leaving the
runway, Projects a hangar, Overview the apron with one stand lit,
Activity the logbook, Notifications a beacon. Utility glyphs (arrows,
chevrons, close) stay plain. Names match the lucide icons they replaced.

## Shape and elevation

Radii carry hierarchy: chip 4, control 7, card 10, panel 14. Three
planes per theme: **canvas** (rail and gutter), **panel** (where pages
live, inset with a 14px radius on desktop), **surface** (cards on the
panel). A surface is `.surface`: a 1px ring plus a soft drop in Day, a
ring plus a top highlight in Night, instead of a border. `.surface-lift`
raises a card on hover. Borders stay for structure only: dividers,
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
  deploys), and a `+` for a new one. The foot holds In flight,
  Notifications, Teams, Settings and the account menu. Hovering a nav
  item shows its `g` chord. Collapsed, items are icons with a tooltip
  and lamps sit on the avatars.
- **Inside a project** the rail swaps to "All projects", a **project
  switcher** (popover with every project and its lamp, keeping the
  current tab), and project nav grouped as main (Overview, Deployments,
  Logs), Observe, Configure. In flight shrinks to one line here.
- **Account menu**: a popover from the person at the foot of the rail:
  Account settings, Teams, Keyboard shortcuts, Documentation, the theme
  switch, Sign out, version.
- **In flight** widget: an asphalt card in the rail while anything is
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
- **Toast** (`components/Toast.tsx`): bottom-right asphalt clearance
  pill (`aria-live="polite"`) for copy, deploy and state actions.
- **Speed & transport**: in-memory SWR cache with GET deduplication and
  mutation invalidation (`lib/cache.ts`), route/tab chunk & data
  prefetching on hover (`lib/prefetch.ts`), adaptive tower polling (5s
  rolling, 20s idle), lazy project tabs, and Brotli/Gzip + immutable
  `/assets/*` caching in `runway-api` (skipping SSE streams).

## Components

- **Buttons**: ink primary (`default`), `brand` orange (`.btn-intent`,
  a lit gradient) only for Deploy and New project, `outline`, `ghost`,
  `destructive`.
- **ProjectCard**: RunwayCover on top, livery avatar overlapping its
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
4. `prefers-reduced-motion` stops the rabbit, the roll and the beacons.
