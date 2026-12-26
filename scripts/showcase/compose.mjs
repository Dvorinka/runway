#!/usr/bin/env node
// Composes raw 2x captures into studio-framed 1600 x 960..1020 WebP boards,
// a refreshed social-preview.png (1280x640) and the overview/deployment
// pair, using Runway's exact tokens and bundled Host Grotesk / JetBrains Mono.
//
//   RAW_DIR=.cache/showcase-raw OUT_DIR=docs/assets node scripts/showcase/compose.mjs
//
// Optional: COMPOSE_ONLY=hero,architecture   CHROME_BIN=google-chrome

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const RAW_DIR = process.env.RAW_DIR || path.join(ROOT, ".cache/showcase-raw");
const OUT_DIR = process.env.OUT_DIR || path.join(ROOT, "docs/assets");
const PROFILE_BASE = path.dirname(process.env.SHOWCASE_PROFILE_DIR || path.join(os.homedir(), ".cache/runway-showcase-work/chrome-profile"));
const CHROME = process.env.CHROME_BIN || ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].find((bin) => {
  try {
    return fs.existsSync(bin) || fs.existsSync(`/usr/bin/${bin}`) || fs.existsSync(`/usr/local/bin/${bin}`);
  } catch {
    return false;
  }
}) || "google-chrome";
const ONLY = (process.env.COMPOSE_ONLY || "").split(",").filter(Boolean);
const THEMES = (process.env.COMPOSE_THEMES || "dark,light").split(",").filter(Boolean);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(PROFILE_BASE, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- local bundled fonts (dashboard/node_modules via pnpm) -------------------
function fontFile(pkg, file) {
  const candidates = [
    path.join(ROOT, "dashboard/node_modules", pkg, "files", file),
    path.join(ROOT, "dashboard/node_modules/.pnpm", pkg, "files", file),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  // pnpm stores under a versioned directory; find it without network calls.
  const base = path.join(ROOT, "dashboard/node_modules/.pnpm");
  if (fs.existsSync(base)) {
    for (const dir of fs.readdirSync(base)) {
      if (!dir.startsWith(pkg.replace("/", "+") + "@")) continue;
      const f = path.join(base, dir, "node_modules", pkg, "files", file);
      if (fs.existsSync(f)) return f;
    }
  }
  throw new Error(`local font not found: ${pkg}/${file}; run pnpm install in dashboard/`);
}
const hostFont = fs.readFileSync(fontFile("@fontsource-variable/host-grotesk", "host-grotesk-latin-wght-normal.woff2"));
const monoFont = fs.readFileSync(fontFile("@fontsource-variable/jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2"));
const fontCss = `
@font-face { font-family: "Host Grotesk Variable"; src: url(data:font/woff2;base64,${hostFont.toString("base64")}) format("woff2"); font-weight: 300 900; font-style: normal; font-display: block; }
@font-face { font-family: "JetBrains Mono Variable"; src: url(data:font/woff2;base64,${monoFont.toString("base64")}) format("woff2"); font-weight: 100 800; font-style: normal; font-display: block; }
`;
const css = fontCss + fs.readFileSync(path.join(ROOT, "scripts/showcase/styles.css"), "utf8");

// --- raw screenshot helpers --------------------------------------------------
function rawUrl(name, theme, suffix = "") {
  const file = path.join(RAW_DIR, `${name}-${theme}${suffix}.png`);
  if (!fs.existsSync(file)) throw new Error(`missing raw screenshot ${file}; run scripts/showcase/capture.mjs first`);
  return pathToFileURL(file).href;
}
const logo = (theme) => fs.readFileSync(path.join(ROOT, `docs/assets/logo-${theme}.svg`), "utf8");
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function fig({ title, route, raw, theme, cls = "", style = "", pos = "top left", suffix = "" }) {
  return `<figure class="fig ${cls}">
    <figcaption class="fig-cap"><span class="fig-title">${esc(title)}</span><span class="fig-path">${esc(route)}</span></figcaption>
    <div class="frame"${style ? ` style="${style}"` : ""}>
      <div class="screen"><img src="${rawUrl(raw, theme, suffix)}" alt="${esc(title)}" style="--pos:${pos}"></div>
    </div>
  </figure>`;
}
function notes(items) {
  return `<div class="notes">${items.map(([t, d]) => `<div class="note"><span class="note-title">${esc(t)}</span><span class="note-desc">${esc(d)}</span></div>`).join("")}</div>`;
}
function top(theme, meta) {
  return `<div class="top"><span class="logo">${logo(theme)}</span><span class="top-meta">${esc(meta)}</span></div>`;
}
function head({ title, lede, single = false }) {
  return `<div class="head${single ? " single" : ""}"><h1 class="title">${esc(title)}</h1>${single ? "" : `<p class="lede">${esc(lede)}</p>`}</div>`;
}
function foot(left, right) {
  return `<div class="foot"><span>${esc(left)}</span><span class="mono">${esc(right)}</span></div>`;
}
function board(theme, cls, inner, height) {
  return `<div class="board ${cls}" style="height:${height}px">${inner}</div>`;
}

// --- panels ------------------------------------------------------------------
const PANELS = [
  {
    name: "hero", height: 1020,
    build(theme) {
      const inner = `
        ${top(theme, "Self-hosted deployments, built on Docker and Postgres")}
        <div class="hero-head">
          <h1>Push to git.<br>Live on your own server.</h1>
          <p>An open-source, self-hosted alternative to Vercel. Connect a repository and every push is built, gets its own URL, and goes live over HTTPS on your own machine.</p>
        </div>
        <div class="hero-stage">
          ${fig({ title: "Projects", route: "/", raw: "home", theme, cls: "hero-home" })}
          <div class="hero-phone"><div class="phone"><div class="phone-screen"><img src="${rawUrl("home", theme, "-mobile")}" alt="Projects on a phone"></div></div></div>
        </div>
        ${notes([
          ["Push to git, live on your server", "GitHub, GitLab, Gitea and Bitbucket pushes build and deploy on your own machine."],
          ["Previews for every branch", "Each branch and pull request gets its own HTTPS URL and is removed when the pull request closes."],
          ["One binary, one database", "The API, workers and CLI are one Rust binary. Postgres holds state and the job queue."],
        ])}
        ${foot("One Rust binary, Postgres as the queue, Docker builds and runs the site.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-hero", inner, 1020);
    },
  },
  {
    name: "deployment-compare", height: 980,
    build(theme) {
      const inner = `
        ${top(theme, "Deployment")}
        ${head({ title: "Hold a new version against the live one", lede: "The compare stage splits production from the preview with the mark's 18.9-degree runway. Below it, the run is one bar of leaning stages to scale." })}
        <div class="stage stage-compare">
          ${fig({ title: "Compare stage and build run", route: "/deployments/f5470b8", raw: "deployment-ready", theme, cls: "lead" })}
          <div class="side">
            ${fig({ title: "Deploying now", route: "/deployments/6e00e55", raw: "deployment-running", theme })}
            ${fig({ title: "Deployment actions", route: "/deployments/f5470b8, menu", raw: "deployment-ready-menu", theme })}
          </div>
        </div>
        ${notes([
          ["Compare stage", "Drag the runway, click, or use the arrow keys to hold this deployment against production."],
          ["Stages and logs", "Each leaning segment is a stage to scale; click it to take the log back to that moment, or switch to runtime output."],
          ["Promote or roll back", "Point production at any ready deployment. Rollback is one action from the deployment menu."],
        ])}
        ${foot("CompareStage, StageTrack, Build and Runtime logs, Promote to production.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-compare", inner, 980);
    },
  },
  {
    name: "deployments-timeline", height: 1000,
    build(theme) {
      const inner = `
        ${top(theme, "Deployments and activity")}
        ${head({ title: "Every deployment on one timeline", lede: "The list filters by status, project and environment in the URL. Timeline is the same data laid across seven days." })}
        <div class="stage stage-timeline">
          ${fig({ title: "Deployments", route: "/deployments", raw: "deployments", theme, cls: "lead" })}
          <div class="side">
            ${fig({ title: "Timeline", route: "/deployments, timeline", raw: "deployments-timeline", theme, pos: "top left", cls: "timeline" })}
            ${fig({ title: "Activity", route: "/activity", raw: "activity", theme, cls: "activity" })}
          </div>
        </div>
        ${notes([
          ["Filters in the URL", "Search by commit, branch or project; status, environment and project filters survive a reload."],
          ["Timeline", "Every deployment is a lamp on its project lane across seven days; an active run draws the dashed centreline."],
          ["Activity log", "Deploys, invites and team changes, grouped by day and exportable as CSV."],
        ])}
        ${foot("Deployments, Timeline, Activity. List and timeline views in the URL.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-timeline", inner, 1000);
    },
  },
  {
    name: "project-observe", height: 1020,
    build(theme) {
      const p = "/projects/storefront";
      const inner = `
        ${top(theme, "Project, Observe")}
        ${head({ title: "See what the site serves and how it performs", lede: "Overview holds production facts against the live site; analytics stores no IP addresses, and visitors report Core Web Vitals." })}
        <div class="stage stage-observe">
          <div class="obs-row1">
            ${fig({ title: "Overview", route: p, raw: "project-overview", theme })}
            ${fig({ title: "Analytics", route: `${p}?tab=analytics`, raw: "project-analytics", theme })}
          </div>
          <div class="obs-row2">
            ${fig({ title: "Speed insights", route: `${p}?tab=speed`, raw: "project-speed", theme })}
            ${fig({ title: "Runtime logs", route: `${p}?tab=logs`, raw: "project-logs", theme })}
          </div>
        </div>
        ${notes([
          ["Production at a glance", "The split card holds production facts on the left and the live site on the right."],
          ["Privacy-first analytics", "Pageviews, visitors and referrers use a daily rotating hash; no cookies and no raw IP addresses."],
          ["Vitals and runtime logs", "Visitors report LCP, INP, CLS, FCP and TTFB; runtime logs merge the project's recent deployments."],
        ])}
        ${foot("RunwaySplit production card, built-in analytics, speed insights and merged logs.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-observe", inner, 1020);
    },
  },
  {
    name: "project-configure", height: 1020,
    build(theme) {
      const p = "/projects/storefront";
      const inner = `
        ${top(theme, "Project, Configure")}
        ${head({ title: "Configure the site without leaving the project", lede: "Domains, managed services, encrypted variables, redirects, HTTP cron and signed webhooks each live in one place." })}
        <div class="stage stage-configure">
          ${fig({ title: "Domains", route: `${p}?tab=domains`, raw: "project-domains", theme })}
          ${fig({ title: "Services", route: `${p}?tab=services`, raw: "project-services", theme })}
          ${fig({ title: "Environment", route: `${p}?tab=environment`, raw: "project-environment", theme })}
          ${fig({ title: "Redirects", route: `${p}?tab=redirects`, raw: "project-redirects", theme })}
          ${fig({ title: "Cron", route: `${p}?tab=cron`, raw: "project-cron", theme })}
          ${fig({ title: "Webhooks", route: `${p}?tab=webhooks`, raw: "project-webhooks", theme })}
        </div>
        ${notes([
          ["Domains and TLS", "Custom hostnames verify against DNS, assign through Cloudflare, and get Let's Encrypt or tunnel routing."],
          ["Managed services and variables", "KV and blob primitives sit under /_runway; Postgres, MongoDB and Redis run from team storage."],
          ["Traffic rules", "Redirects, HTTP cron and signed webhooks run beside the site with no extra service."],
        ])}
        ${foot("Domains, Services, Environment, Redirects, Cron, Webhooks.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-configure", inner, 1020);
    },
  },
  {
    name: "workspace-ops", height: 1020,
    build(theme) {
      const inner = `
        ${top(theme, "Teams, instance and docs")}
        ${head({ title: "Run the team, the instance and the docs in one place", lede: "Members, usage, notifications, scoped keys, Git providers, storage, runners and the bundled documentation." })}
        <div class="stage stage-workspace">
          ${fig({ title: "Team and members", route: "/teams/northwind", raw: "team", theme })}
          ${fig({ title: "Usage", route: "/usage", raw: "usage", theme })}
          ${fig({ title: "Notifications", route: "/notifications", raw: "notifications", theme })}
          ${fig({ title: "API keys and Git providers", route: "/settings#account-keys", raw: "settings-keys", theme })}
          ${fig({ title: "Team storage", route: "/teams/northwind#team-storage", raw: "team-storage", theme })}
          ${fig({ title: "Cloudflare, KERN executor and webhooks", route: "/teams/northwind#team-cloudflare", raw: "team-cloudflare", theme })}
          ${fig({ title: "Remote Docker nodes", route: "/settings#account-nodes", raw: "settings-nodes", theme })}
          ${fig({ title: "Documentation", route: "/docs", raw: "docs", theme })}
          ${fig({ title: "Teams", route: "/teams", raw: "teams", theme })}
        </div>
        ${notes([
          ["Teams and members", "Invite people by email, assign owner, admin or member roles, and keep an audit log."],
          ["Usage, alerts and docs", "Per-team deploy, build and bandwidth totals, deploy alerts, and searchable docs served by the instance."],
          ["Instance settings", "Scoped API keys, Git providers, remote Docker nodes, team storage and the KERN executor."],
        ])}
        ${foot("Teams, Usage, Notifications, Settings, Storage, KERN executor, Docs.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-workspace", inner, 1020);
    },
  },
  {
    name: "entry-mobile", height: 1020,
    build(theme) {
      const inner = `
        ${top(theme, "Entry points and phone")}
        ${head({ title: "Sign in, status and search, on desktop and on a phone", lede: "The sign-in split, the public status page and the command palette share the same shell as every authenticated page." })}
        <div class="stage stage-entry">
          <div class="entry-top">
            ${fig({ title: "Sign in", route: "/login", raw: "login", theme })}
            ${fig({ title: "Public status page", route: "/status/storefront", raw: "status", theme })}
            ${fig({ title: "Command palette", route: "/, Ctrl or Cmd K", raw: "palette", theme })}
          </div>
          <div class="entry-phones">
            <div class="entry-phone"><div class="phone"><div class="phone-screen"><img src="${rawUrl("home", theme, "-mobile")}" alt="Projects on a phone"></div></div><div class="phone-cap"><b>Projects</b><span>390 px, card per site</span></div></div>
            <div class="entry-phone"><div class="phone"><div class="phone-screen"><img src="${rawUrl("deployment-ready", theme, "-mobile")}" alt="Deployment compare on a phone"></div></div><div class="phone-cap"><b>Deployment compare</b><span>Runway slider and stages</span></div></div>
            <div class="entry-phone"><div class="phone"><div class="phone-screen"><img src="${rawUrl("project-domains", theme, "-mobile")}" alt="Project tabs on a phone"></div></div><div class="phone-cap"><b>Project tabs</b><span>Scrolling tab strip</span></div></div>
          </div>
        </div>
        ${notes([
          ["Sign in", "The sign-in page uses the same slanted runway split as the mark, with the primary Deploy orange."],
          ["Public status page", "An opt-in page per project reports environment health and 30-day uptime from container samples."],
          ["Command palette and phone", "Ctrl or Cmd and K finds projects, deployments and actions; phone layouts keep the runway intact."],
        ])}
        ${foot("Login, Status, Command palette and 390 px captures of Projects, Deployment and Project tabs.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-entry", inner, 1020);
    },
  },
  {
    name: "architecture", height: 980,
    build(theme) {
      const inner = `
        ${top(theme, "Architecture")}
        ${head({ title: "One binary, one database, your Docker host", lede: "Git providers, the CLI and agents feed one Rust binary. Postgres stores state and claims jobs; Docker or KERN builds the sites and Traefik serves them." })}
        <div class="arch-wrap">${architectureSvg()}</div>
        ${notes([
          ["Single binary", "API, worker and CLI ship in runway. Worker loops run as tasks in the same process, with no Redis to run."],
          ["Postgres is the queue", "Jobs are claimed with SELECT FOR UPDATE SKIP LOCKED; the same database stores projects, aliases and encrypted secrets."],
          ["Your edge, your choice", "Traefik issues Let's Encrypt certificates directly, or routes through a Cloudflare Tunnel when ports cannot be opened."],
        ])}
        ${foot("API, worker, CLI, Postgres queue, Docker or KERN executor, Traefik edge and /_runway/* service plane.", "github.com/Dvorinka/runway")}`;
      return board(theme, "panel-architecture", inner, 980);
    },
  },
];

function architectureSvg() {
  const T = (x, y, cls, size, weight, text, extra = "") =>
    `<text x="${x}" y="${y}" class="${cls}" font-size="${size}" font-weight="${weight}" ${extra}>${esc(text)}</text>`;
  const card = (x, y, w, h, cls = "arch-card") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" class="${cls}"/>`;
  const panel = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="arch-panel"/>`;
  const pill = (x, y, w, label) => `<rect x="${x}" y="${y}" width="${w}" height="25" rx="6" class="arch-pill"/>${T(x + w / 2, y + 17, "arch-m", 11, 500, label, 'text-anchor="middle"')}`;
  const mark = `<g transform="translate(288 76) scale(0.128)"><path class="arch-mark" d="M61.8 213.3A108 108 0 0 1 154.5 23.3ZM182.8 35.0A108 108 0 0 1 141.5 235.1Z"/></g>`;
  return `<svg viewBox="0 0 1496 612" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Runway architecture">
  <defs>
    <marker id="arr-ink" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="var(--muted)"/></marker>
    <marker id="arr-intent" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="var(--intent)"/></marker>
  </defs>

  <!-- triggers -->
  ${T(0, 22, "arch-t", 14, 600, "Where deploys start")}
  ${card(0, 40, 228, 148)}
  ${T(18, 70, "arch-t", 17, 600, "Git push")}
  ${T(18, 94, "arch-muted", 12.5, 400, "GitHub, GitLab, Gitea,")}
  ${T(18, 112, "arch-muted", 12.5, 400, "Bitbucket, GitHub Enterprise")}
  ${T(18, 140, "arch-m", 11.5, 500, "northwind/storefront")}
  ${T(18, 158, "arch-m", 11.5, 500, "push to main or a pull request")}

  ${card(0, 204, 228, 154)}
  ${T(18, 234, "arch-t", 17, 600, "Terminal")}
  ${T(18, 258, "arch-m", 11.5, 500, "runway login")}
  ${T(18, 278, "arch-m", 11.5, 500, "runway link")}
  ${T(18, 298, "arch-m", 11.5, 500, "runway deploy --follow")}
  ${T(18, 318, "arch-m", 11.5, 500, "runway rollback")}
  ${T(18, 338, "arch-m", 11.5, 500, "runway env pull")}

  ${card(0, 374, 228, 152)}
  ${T(18, 404, "arch-t", 17, 600, "Agents and CI")}
  ${T(18, 428, "arch-m", 11.5, 500, "/api/mcp")}
  ${T(18, 446, "arch-m", 11.5, 500, "/api/v1/openapi.json")}
  ${T(18, 472, "arch-muted", 12.5, 400, "Scoped API keys for read,")}
  ${T(18, 490, "arch-muted", 12.5, 400, "deploy, env or manage.")}

  <!-- core -->
  ${card(264, 40, 440, 572)}
  ${mark}
  ${T(330, 104, "arch-t", 29, 650, "runway")}
  ${T(462, 103, "arch-muted", 12.5, 400, "One Rust binary, three roles")}
  ${panel(284, 122, 400, 94)}
  ${T(302, 147, "arch-t", 16, 600, "API and dashboard")}
  ${T(302, 169, "arch-muted", 12.5, 400, "Axum REST, SSE, webhooks, MCP and OpenAPI")}
  ${T(302, 188, "arch-muted", 12.5, 400, "Serves the embedded dashboard and service plane")}
  ${T(668, 147, "arch-m", 11, 500, "serve", 'text-anchor="end"')}

  ${panel(284, 230, 400, 94)}
  ${T(302, 255, "arch-t", 16, 600, "Worker")}
  ${T(302, 277, "arch-muted", 12.5, 400, "Deploy pipeline, cron, monitor and reconcile")}
  ${T(302, 296, "arch-muted", 12.5, 400, "Claims jobs from Postgres, builds and routes")}
  ${T(668, 255, "arch-m", 11, 500, "worker", 'text-anchor="end"')}

  ${panel(284, 338, 400, 48)}
  ${T(302, 367, "arch-t", 16, 600, "CLI")}
  ${T(352, 367, "arch-m", 11.5, 500, "runway deploy, rollback, env pull, logs")}
  ${T(668, 367, "arch-m", 11, 500, "cli", 'text-anchor="end"')}

  ${panel(284, 402, 400, 186)}
  ${T(302, 431, "arch-t", 16, 600, "Service plane")}
  ${T(668, 431, "arch-m", 11.5, 500, "/_runway/*", 'text-anchor="end"')}
  ${T(302, 454, "arch-muted", 12.5, 400, "KV values in Postgres, blob files on local disk.")}
  ${T(302, 473, "arch-muted", 12.5, 400, "HTTP cron calls signed with X-Runway-Cron-Signature.")}
  ${T(302, 492, "arch-muted", 12.5, 400, "Secret and publishable tokens scoped per project.")}
  ${pill(302, 544, 64, "KV")}
  ${pill(376, 544, 74, "Blob")}
  ${pill(460, 544, 102, "HTTP cron")}
  ${pill(572, 544, 94, "Tokens")}

  <!-- data and execution -->
  ${card(760, 40, 340, 250)}
  ${T(778, 74, "arch-t", 19, 600, "Postgres")}
  ${T(778, 98, "arch-muted", 13, 400, "State and job queue in one database")}
  ${panel(778, 114, 304, 34)}
  ${T(790, 136, "arch-m", 11, 500, "SELECT ... FOR UPDATE SKIP LOCKED")}
  ${T(778, 176, "arch-muted", 12.5, 400, "Projects, deployments, aliases, redirects")}
  ${T(778, 195, "arch-muted", 12.5, 400, "Encrypted env vars, domains, audit log")}
  ${T(778, 214, "arch-muted", 12.5, 400, "Analytics events, RUM vitals, metrics")}
  ${T(778, 246, "arch-m", 11.5, 500, "migrations 0001..0032, sqlx")}
  ${T(778, 266, "arch-muted", 12.5, 400, "No Redis, no external broker")}

  ${card(760, 320, 340, 292)}
  ${T(778, 354, "arch-t", 19, 600, "Docker or KERN executor")}
  ${T(778, 378, "arch-muted", 13, 400, "Builds the site and runs its container")}
  ${T(778, 406, "arch-muted", 12.5, 400, "BuildKit or preset image per framework:")}
  ${T(778, 425, "arch-muted", 12.5, 400, "Next.js, Astro, SvelteKit, Nuxt, Vite, static")}
  ${T(778, 444, "arch-muted", 12.5, 400, "or any Dockerfile, on your Docker host.")}
  ${T(778, 478, "arch-muted", 12.5, 400, "Optional remote Docker nodes over mTLS,")}
  ${T(778, 497, "arch-muted", 12.5, 400, "or a KERN control plane configured per team.")}
  ${panel(778, 518, 304, 34)}
  ${T(790, 540, "arch-m", 11, 500, "deployment -> build -> container -> alias")}
  ${T(778, 580, "arch-muted", 12.5, 400, "KERN credentials stay encrypted at rest.")}

  <!-- edge and live site -->
  ${card(1150, 40, 346, 250)}
  ${T(1168, 74, "arch-t", 19, 600, "Traefik")}
  ${T(1168, 98, "arch-muted", 13, 400, "Domains, HTTPS and preview URLs")}
  ${T(1168, 128, "arch-muted", 12.5, 400, "Let's Encrypt certificates on a VPS with")}
  ${T(1168, 146, "arch-muted", 12.5, 400, "ports 80 and 443 open.")}
  ${T(1168, 174, "arch-muted", 12.5, 400, "Cloudflare Tunnel for home servers,")}
  ${T(1168, 192, "arch-muted", 12.5, 400, "CGNAT and private addresses.")}
  ${panel(1168, 212, 310, 58)}
  ${T(1180, 234, "arch-m", 11, 500, "shop.example.com -> storefront")}
  ${T(1180, 253, "arch-m", 11, 500, "*.deploy.example.com -> previews")}

  ${card(1150, 320, 346, 292)}
  ${T(1168, 354, "arch-t", 19, 600, "Deployed site")}
  ${T(1168, 378, "arch-muted", 13, 400, "Live over HTTPS on your own server")}
  ${T(1168, 406, "arch-muted", 12.5, 400, "Every branch and pull request gets an alias.")}
  ${T(1168, 425, "arch-muted", 12.5, 400, "The preview goes away when the PR closes.")}
  ${T(1168, 455, "arch-muted", 12.5, 400, "The site calls its own instance for data:")}
  ${T(1168, 482, "arch-m", 11.5, 500, "fetch('/_runway/kv/public/rates')")}
  ${panel(1168, 502, 310, 92)}
  ${T(1180, 526, "arch-m", 11, 500, "Storefront, API, admin, docs")}
  ${T(1180, 546, "arch-muted", 12.5, 400, "Each deployment gets its own URL, and")}
  ${T(1180, 565, "arch-muted", 12.5, 400, "production points at one alias you choose.")}
  ${T(1180, 584, "arch-m", 10.5, 500, "rollback = move the alias back")}

  <!-- connectors -->
  <line x1="228" y1="112" x2="258" y2="112" class="arch-line" marker-end="url(#arr-ink)"/>
  <line x1="228" y1="278" x2="258" y2="278" class="arch-line" marker-end="url(#arr-ink)"/>
  <line x1="228" y1="430" x2="258" y2="430" class="arch-line" marker-end="url(#arr-ink)"/>
  <line x1="704" y1="154" x2="754" y2="154" class="arch-line" marker-start="url(#arr-ink)" marker-end="url(#arr-ink)"/>
  ${T(708, 144, "arch-muted", 10.5, 500, "state, jobs")}
  <path d="M704 262 L 722 262 L 722 430 L 754 430" class="arch-flow" marker-end="url(#arr-intent)"/>
  <path d="M1100 450 L 1126 450 L 1126 164 L 1144 164" class="arch-flow" marker-end="url(#arr-intent)"/>
  <line x1="1323" y1="290" x2="1323" y2="314" class="arch-line" marker-end="url(#arr-ink)"/>
  </svg>`;
}

// --- compose to images -------------------------------------------------------
function launchChrome(userDataDir) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--disable-extensions", "--disable-background-networking", "--hide-scrollbars",
    "--mute-audio", "--allow-file-access-from-files", "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`, "about:blank",
  ];
  const proc = spawn(CHROME, args, { stdio: ["ignore", "ignore", "pipe"] });
  return new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => { proc.kill("SIGKILL"); reject(new Error(`Chrome did not start:\n${stderr}`)); }, 20000);
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ proc, wsUrl: m[1] }); }
    });
    proc.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Chrome exited early (${code}):\n${stderr}`)); });
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.waiters = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ready.catch(() => {});
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        this.waiters = this.waiters.filter((w) => {
          if (w.sessionId !== msg.sessionId || w.method !== msg.method) return true;
          clearTimeout(w.timer);
          w.resolve(msg.params);
          return false;
        });
      }
    });
  }
  async send(method, params = {}, sessionId) {
    await this.ready;
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  waitEvent(sessionId, method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== entry);
        reject(new Error(`timed out waiting for ${method}`));
      }, timeoutMs);
      const entry = { sessionId, method, resolve, timer };
      this.waiters.push(entry);
    });
  }
  close() { this.ws.close(); }
}

async function evalJS(cdp, sid, expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid);
  if (res.exceptionDetails) throw new Error(`JS error: ${res.exceptionDetails.text}`);
  return res.result?.value;
}

function doc(theme, boardHtml) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body class="${theme}">${boardHtml}</body></html>`;
}

async function renderCard(cdp, { html, width, height, dsr, format, quality, outPath, tmpDir, name }) {
  const file = path.join(tmpDir, `${name}.html`);
  fs.writeFileSync(file, html);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  try {
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dsr, mobile: false }, sessionId);
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sessionId);
    const loaded = cdp.waitEvent(sessionId, "Page.loadEventFired", 15000);
    await cdp.send("Page.navigate", { url: pathToFileURL(file).href }, sessionId);
    await loaded;
    await evalJS(cdp, sessionId, `(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.complete ? null : new Promise((res) => { img.onload = res; img.onerror = res; })));
      return true;
    })()`);
    await sleep(120);
    const params = { format };
    if (quality) params.quality = quality;
    const { data } = await cdp.send("Page.captureScreenshot", params, sessionId);
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

function legacyCard(theme, rawName) {
  return `<div class="legacy ${theme}"><img src="${rawUrl(rawName, theme)}" alt=""></div>`;
}

function socialBody() {
  const logoDark = logo("dark");
  const boltSvg = `<svg viewBox="0 0 84 640" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M62 0 L26 640" fill="none" stroke="#090908" stroke-width="64"/>
    <path d="M56 14 L26 624" fill="none" stroke="#ff4d00" stroke-width="7" stroke-dasharray="24 20"/>
  </svg>`;
  return `<div class="social">
    <div class="social-left">
      <div class="social-logo">${logoDark}</div>
      <div>
        <p class="social-sub">An open-source, self-hosted alternative to Vercel. Every push is built, gets its own URL, and goes live over HTTPS on your own server.</p>
        <p class="social-repo">github.com/Dvorinka/runway</p>
      </div>
    </div>
    <div class="social-right"></div>
    <div class="social-bolts">${boltSvg}</div>
    <div class="social-tag">One Rust binary. Postgres is the queue.</div>
    <div class="social-head"><h1>Push to git.<br>Live on your<br>own server.</h1></div>
  </div>`;
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(PROFILE_BASE, "compose-"));
  const userDataDir = fs.mkdtempSync(path.join(PROFILE_BASE, "chrome-compose-"));
  const { proc, wsUrl } = await launchChrome(userDataDir);
  const cdp = new CDP(wsUrl);
  let failures = [];
  try {
    for (const theme of THEMES) {
      for (const panel of PANELS) {
        if (ONLY.length && !ONLY.includes(panel.name)) continue;
        const html = doc(theme, panel.build(theme));
        const out = path.join(OUT_DIR, `showcase-${panel.name}-${theme}.webp`);
        await renderCard(cdp, { html, width: 1600, height: panel.height, dsr: 2, format: "webp", quality: 86, outPath: out, tmpDir, name: `${panel.name}-${theme}` });
        const bytes = fs.statSync(out).size;
        console.log(`rendered ${path.basename(out)} (${panel.height} logical, ${bytes} bytes)`);
      }
      // refreshed legacy asset pair from the raw home and deployment captures
      if (!ONLY.length || ONLY.includes("legacy")) {
        await renderCard(cdp, { html: doc(theme, legacyCard(theme, "home")), width: 1360, height: 850, dsr: 2, format: "webp", quality: 84, outPath: path.join(OUT_DIR, `overview-${theme}.webp`), tmpDir, name: `overview-${theme}` });
        await renderCard(cdp, { html: doc(theme, legacyCard(theme, "deployment-ready")), width: 1360, height: 850, dsr: 2, format: "webp", quality: 84, outPath: path.join(OUT_DIR, `deployment-${theme}.webp`), tmpDir, name: `deployment-${theme}` });
        console.log(`refreshed overview-${theme}.webp and deployment-${theme}.webp`);
      }
    }
    if (!ONLY.length || ONLY.includes("social")) {
      await renderCard(cdp, { html: doc("dark", socialBody()), width: 1280, height: 640, dsr: 1, format: "png", outPath: path.join(OUT_DIR, "social-preview.png"), tmpDir, name: "social-preview" });
      console.log(`rendered social-preview.png (1280x640)`);
    }
  } finally {
    try { cdp.close(); } catch {}
    try { proc.kill("SIGTERM"); } catch {}
    await Promise.race([new Promise((r) => proc.once("exit", r)), sleep(1000)]);
    try { if (proc && proc.exitCode === null) proc.kill("SIGKILL"); } catch {}
    await sleep(150);
    for (const dir of [tmpDir, userDataDir]) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
