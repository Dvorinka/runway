---
name: Runway Dashboard
description: Airfield. An operations lens for shipping frontends, lit the way a runway is lit.
colors:
  night:
    canvas: "#0f131a"
    surface: "#141a23"
    raised: "#1a212c"
    rule: "#232c39"
    ink: "#e7ebf0"
    muted: "#8b96a7"
    intent-ink: "#ff7a3d"
    go: "#3ddc8b"
    stop: "#ff5c63"
    hold: "#f7b53a"
    taxi: "#5b95ff"
  day:
    canvas: "#edf0f3"
    surface: "#ffffff"
    ink: "#0f131a"
    intent-ink: "#c43a00"
    go: "#0f9d58"
    stop: "#d4303c"
    hold: "#b26b00"
    taxi: "#2160e0"
  intent: "#ff4d00"
  asphalt: "#161c25 (night) / #1b222d (day)"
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
switched in the rail (Day, System, Night). `data-theme` on `<html>` is set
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

## Signature visuals

- **FlightPath** (`components/viz/FlightPath.tsx`): the logo's taxiway and
  runway drawn as the deployment lifecycle. Stages sit on the route
  (Queued, Building, Deploying, Finalizing, Ready), the lit segment is
  done, the dashed leg is the active stage, a red leg is where it failed.
  Per-stage times come from the `step` markers in the build log.
- **TrafficStrip** (Overview): one asphalt lane per project across 24
  hours or 7 days, a lamp per deployment, in-flight ones rolling at the
  threshold. Hover or focus a lamp for its details.
- **RunwayStrip** (project cards, project overview): the last N
  deployments as edge lights on a strip of asphalt, oldest to newest.
- **ApproachLights**: the "rabbit" sequence, the loading and in-flight
  indicator.
- **Approach scene** (sign-in): one CSS-3D runway plane with markings
  rolling toward the viewer. The only ambient motion in the product.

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

## Shape and elevation

Radii carry hierarchy: chip 4, control 7, card 10, panel 14. Panels are
the big framed surfaces (FlightPath summary, terminal, traffic strip);
cards are everything inside a page section. Structure comes from surface
tone and 1px rules. Shadows only on floating layers (menus, palette,
drawer): `shadow-float`.

## Shell

- **Rail, 248px**: wordmark and version, Find (`⌘K`), main nav (Overview,
  Projects, Deployments, Activity, Usage, then Notifications, Teams,
  Settings). Inside a project the rail swaps to project nav grouped as
  main (Overview, Deployments, Logs), Observe, Configure.
- **In flight** widget: appears in the rail while anything is building or
  deploying, with elapsed times; links straight to the deployment.
- **Top bar** (lg+): breadcrumbs (Projects, project, deployment) and Docs.
- **Mobile** (<lg): sticky top bar with wordmark, Find and menu; the rail
  becomes a drawer. Project tabs become a horizontal strip.
- **Command palette** (`⌘K`) and `g` chords (`g o`, `g p`, `g d`, `g u`,
  ...); `?` lists them.

## Components

- **Buttons**: ink primary (`default`), `brand` orange only for Deploy and
  first-run creation, `outline`, `ghost`, `destructive`.
- **Segmented**: radiogroup for view switches and filters.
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
