#!/usr/bin/env node
// Captures live 2x raw screenshots of every Runway dashboard route in dark
// and light, on desktop (1440x900) and phone (390x844). Uses headless Chrome
// over the DevTools protocol with Node built-ins only.
//
//   RUNWAY_BASE_URL=http://127.0.0.1:18077 RAW_DIR=.cache/showcase-raw \
//     RUNWAY_EMAIL=maya@example.com RUNWAY_PASSWORD=... node scripts/showcase/capture.mjs
//
// Optional: RUNWAY_TEAM_ID, RUNWAY_PROJECT_ID, RUNWAY_INVITE_ID, CHROME_BIN,
//           CAPTURE_ONLY=home,deployment-ready   (comma separated slugs)
//           CAPTURE_THEMES=dark,light   CAPTURE_VIEWPORTS=desktop,mobile
//
// Preview addresses live on *.example.com and do not resolve; they are drawn
// inline as synthetic demo sites (Northwind) so screenshots show real state.
// The demo server should be seeded with the Northwind demo dataset.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const BASE = (process.env.RUNWAY_BASE_URL || "http://127.0.0.1:18077").replace(/\/+$/, "");
const RAW_DIR = process.env.RAW_DIR || path.join(ROOT, ".cache/showcase-raw");
const PROFILE_DIR = process.env.SHOWCASE_PROFILE_DIR || path.join(os.homedir(), ".cache/runway-showcase-work/chrome-profile");
const profileBase = path.dirname(PROFILE_DIR);
function primeProfileDir() { fs.mkdirSync(profileBase, { recursive: true }); }
const EMAIL = process.env.RUNWAY_EMAIL || "maya@example.com";
const PASSWORD = process.env.RUNWAY_PASSWORD || "demo-pass-2026";
const THEMES = (process.env.CAPTURE_THEMES || "dark,light").split(",").filter(Boolean);
const VIEWPORTS = (process.env.CAPTURE_VIEWPORTS || "desktop,mobile").split(",").filter(Boolean);
const ONLY = (process.env.CAPTURE_ONLY || "").split(",").filter(Boolean);
const CONCURRENCY = Math.max(1, Number(process.env.CAPTURE_CONCURRENCY || 1));

const CHROME = process.env.CHROME_BIN || ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].find((bin) => {
  try {
    return fs.existsSync(bin) || fs.existsSync(`/usr/bin/${bin}`) || fs.existsSync(`/usr/local/bin/${bin}`);
  } catch {
    return false;
  }
}) || "google-chrome";

fs.mkdirSync(RAW_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- synthetic demo sites for preview iframes (Northwind) --------------------
const T = (x, y, s, f, t, w = 500, ff = "Host Grotesk", ex = "") => `<text x=${x} y=${y} font-size=${s} fill="${f}" font-weight=${w} font-family="${ff}" ${ex}>${t}</text>`;
const R = (x, y, w, h, f, r = 0) => `<rect x=${x} y=${y} width=${w} height=${h} rx=${r} fill="${f}"/>`;
const SITE = {
  storefront: R(0, 0, 640, 400, "#f1ece1") + T(32, 42, 15, "#22201c", "Northwind", 700) + T(430, 42, 13, "#5b564c", "Lighting   Tables   Cart (2)") + T(32, 138, 45, "#22201c", "Lamps for long", 400, "Georgia") + T(32, 188, 45, "#22201c", "evenings", 400, "Georgia") + T(32, 240, 15, "#6a645a", "Hand-finished in small batches.") + R(32, 266, 128, 40, "#22201c", 20) + T(55, 291, 13, "#f1ece1", "Shop lighting", 600) + R(372, 70, 236, 330, "#d6b27e", 10) + `<path d="M455 118h70l34 92H421z" fill="#2f4a3d"/><path d="M487 210h6v130h-6zM455 340h70v7h-70z" fill="#22201c"/>`,
  docs: R(0, 0, 640, 400, "#ffffff") + R(0, 0, 160, 400, "#f6f7f9") + T(22, 38, 14, "#111", "Northwind Docs", 700) + ["Quick start", "Install", "Configuration", "Headers", "Domains", "CLI"].map((t, i) => (i ? "" : R(12, 62, 136, 26, "#e7ecff", 5)) + T(22, 80 + i * 30, 12.5, i ? "#667" : "#2742c9", t)).join("") + T(196, 76, 32, "#0c0f16", "Quick start", 700) + T(196, 110, 14, "#556", "Ship your first site in about two minutes.") + R(196, 134, 410, 96, "#10131a", 8) + T(214, 166, 13, "#8ef0c0", "$ npm i -g runway", 400, "JetBrains Mono") + T(214, 190, 13, "#dfe6f3", "$ runway link", 400, "JetBrains Mono") + T(214, 214, 13, "#dfe6f3", "$ runway deploy", 400, "JetBrains Mono") + T(196, 272, 19, "#0c0f16", "Next steps", 650) + R(196, 290, 196, 70, "#f6f7f9", 8) + R(410, 290, 196, 70, "#f6f7f9", 8) + T(212, 330, 13, "#223", "Add a domain", 600) + T(426, 330, 13, "#223", "Set variables", 600),
  api: R(0, 0, 640, 400, "#101418") + T(30, 46, 14, "#7ee2b8", "GET /v1/health", 500, "JetBrains Mono") + T(560, 46, 14, "#7ee2b8", "200", 500, "JetBrains Mono") + ['{', '  "status": "ok",', '  "region": "eu-central",', '  "version": "2.14.0",', '  "checks": {', '    "database": "ok",', '    "queue": "ok"', '  }', '}'].map((t, i) => T(30, 96 + i * 30, 17, i % 2 ? "#c8d4e0" : "#93a4b6", t.replace(/ /g, "&#160;"), 400, "JetBrains Mono")).join(""),
  marketing: R(0, 0, 640, 400, "#143c33") + T(32, 42, 15, "#eaf3df", "northwind", 700) + T(32, 160, 62, "#dff27a", "Furniture", 700, "Host Grotesk", 'letter-spacing="-2.5"') + T(32, 222, 62, "#dff27a", "that stays.", 700, "Host Grotesk", 'letter-spacing="-2.5"') + T(32, 262, 15, "#b9d0c0", "Repairable by design, delivered flat.") + R(32, 290, 120, 40, "#dff27a", 8) + T(52, 315, 13, "#143c33", "See the range", 650) + R(400, 60, 240, 340, "#0f2e27") + `<path d="M440 210h160v26H440zM452 236h14v110h-14zM574 236h14v110h-14zM440 120h16v92h-16zM584 120h16v92h-16zM440 128h160v16H440zM440 164h160v14H440z" fill="#e98b4e"/>`,
  admin: R(0, 0, 640, 400, "#fbfbfc") + R(0, 0, 120, 400, "#191b22") + T(18, 36, 13, "#fff", "Admin", 700) + ["Orders", "Stock", "Refunds", "People"].map((t, i) => T(18, 76 + i * 28, 12.5, i ? "#8b90a0" : "#fff", t)).join("") + T(146, 46, 22, "#111", "Orders", 700) + R(146, 64, 468, 1, "#e3e5ea") + [["#4821", "Lamp No. 4", "Paid"], ["#4820", "Oak table", "Packing"], ["#4819", "Wall light", "Paid"], ["#4818", "Bench", "Refunded"], ["#4817", "Lamp No. 2", "Paid"], ["#4816", "Shelf", "Sent"], ["#4815", "Lamp No. 4", "Sent"]].map((r, i) => T(146, 98 + i * 42, 13, "#667", r[0], 500, "JetBrains Mono") + T(230, 98 + i * 42, 13, "#111", r[1], 600) + R(500, 82 + i * 42, 82, 24, ["#dcf5e7", "#fff0d2", "#dcf5e7", "#f3e3e3", "#dcf5e7", "#e4e9fb", "#e4e9fb"][i], 12) + T(541, 98 + i * 42, 12, "#223", r[2], 500, "Host Grotesk", 'text-anchor="middle"') + R(146, 114 + i * 42, 468, 1, "#eceef2")).join(""),
  "status-page": R(0, 0, 640, 400, "#ffffff") + T(60, 60, 17, "#111", "Northwind status", 700) + R(60, 84, 520, 58, "#12825a", 8) + T(84, 119, 18, "#fff", "All systems operational", 650) + ["Shop", "API", "Checkout"].map((n, j) => T(60, 184 + j * 72, 14, "#111", n, 600) + T(580, 184 + j * 72, 12.5, "#667", ["100%", "99.98%", "100%"][j], 500, "Host Grotesk", 'text-anchor="end"') + Array.from({ length: 60 }, (_, i) => R(60 + i * 8.7, 194 + j * 72, 6, 26, j == 1 && i == 41 ? "#e0a21b" : "#2aa876", 1.5)).join("")).join(""),
};

function storePage(o) {
  return `<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><style>*{margin:0;box-sizing:border-box}body{background:${o.bg};color:${o.ink};font-family:Georgia,serif}nav{display:flex;justify-content:space-between;padding:30px 52px;font:600 20px "Host Grotesk",system-ui}nav span{font-weight:400;opacity:.75;font-size:17px;word-spacing:18px}main{display:grid;grid-template-columns:1.1fr 1fr;gap:44px;padding:26px 52px}h1{font-size:84px;font-weight:400;line-height:1;letter-spacing:-2px;padding-top:40px}p{font:20px/1.55 system-ui;margin:26px 0 34px;opacity:.8;max-width:30ch}a{display:inline-block;font:600 18px system-ui;background:${o.btn};color:${o.bt};padding:17px 30px;border-radius:99px}.v{height:560px;border-radius:14px;background:${o.ph};position:relative;overflow:hidden}.v svg{position:absolute;inset:0;width:100%;height:100%}@media(max-width:700px){main{grid-template-columns:1fr;padding:16px 24px}h1{font-size:50px;padding-top:8px}nav{padding:22px 24px}nav span{display:none}p{margin:16px 0 22px}.v{height:330px}}</style><nav>Northwind<span>Lighting Tables Journal Cart</span></nav><main><div><h1>${o.h}</h1><p>${o.p}</p><a>${o.cta}</a></div><div class=v><svg viewBox="0 0 400 560" preserveAspectRatio="xMidYMid slice">${o.glow ? `<path d="M150 230 60 560h280l-90-330z" fill="${o.glow}"/>` : ""}<path d="M150 90h100l58 140H92z" fill="${o.shade}"/><path d="M195 230h10v250h-10zM145 480h110v11H145z" fill="${o.leg}"/></svg></div></main>`;
}
const OLD_STORE = storePage({ bg: "#f1ece1", ink: "#22201c", btn: "#22201c", bt: "#f1ece1", ph: "#d6b27e", shade: "#2f4a3d", leg: "#22201c", h: "Lamps for long evenings", p: "Hand-finished in small batches, repaired for life.", cta: "Shop lighting" });
const NEW_STORE = storePage({ bg: "#18332a", ink: "#f8edd3", btn: "#f2b84b", bt: "#18332a", ph: "#e9b24a", shade: "#a33b1f", leg: "#18332a", glow: "#f7d98f", h: "Winter light, made slowly", p: "The new collection. Free delivery until 6 January.", cta: "See the range" });
const SITE_BG = { docs: "#f6f7f9", api: "#101418", marketing: "#143c33", admin: "#191b22", "status-page": "#fff" };
const PROJECT_NAMES = ["storefront", "docs", "api", "marketing", "admin", "status-page"];
function mockPage(name, isNew) {
  if (name === "storefront") return isNew ? NEW_STORE : OLD_STORE;
  return `<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><style>body{margin:0;background:${SITE_BG[name] || "#fff"}}svg{display:block;width:100%}</style><svg viewBox="0 0 640 400">${SITE[name] || ""}</svg>`;
}

// --- discover demo ids -------------------------------------------------------
async function apiJson(cookie, p) {
  const r = await fetch(BASE + p, { headers: cookie ? { cookie } : {} });
  if (!r.ok) throw new Error(`GET ${p} -> ${r.status}`);
  return r.json();
}

const loginRes = await fetch(BASE + "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!loginRes.ok) throw new Error(`login failed (${loginRes.status}) at ${BASE}; set RUNWAY_EMAIL / RUNWAY_PASSWORD`);
const COOKIE = loginRes.headers.getSetCookie().map((s) => s.split(";")[0]).join("; ");

const [depsRes, projectsRes, teamsRes] = await Promise.all([
  apiJson(COOKIE, "/api/v1/deployments?limit=500&hours=2000"),
  apiJson(COOKIE, "/api/v1/projects"),
  apiJson(COOKIE, "/api/v1/teams"),
]);
const deps = depsRes.deployments || [];
const projects = projectsRes.projects || [];
const teams = teamsRes.teams || [];
const teamId = process.env.RUNWAY_TEAM_ID || (teams.find((t) => t.name === "Northwind") || teams[0])?.id;
const projectId = process.env.RUNWAY_PROJECT_ID || (projects.find((p) => p.name === "storefront") || projects[0])?.id;
const readyDep = deps.find((d) => d.project_name === "storefront" && d.environment_id !== "prod" && d.conclusion === "succeeded");
const failedDep = deps.find((d) => d.conclusion === "failed");
const runningDep = deps.find((d) => d.status === "deploy" && !d.conclusion);
const inviteId = process.env.RUNWAY_INVITE_ID || (await apiJson(COOKIE, `/api/v1/teams/${teamId}/invites`).catch(() => ({ invites: [] }))).invites?.[0]?.id;
if (!readyDep || !failedDep || !runningDep || !projectId || !teamId) {
  throw new Error("demo dataset missing: need seeded storefront, a ready preview, a failed and an in-progress deployment");
}

// --- capture plan ------------------------------------------------------------
const DESKTOP = [
  { slug: "home", path: "/" },
  { slug: "home-new", path: "/?new=1" },
  { slug: "deployment-ready", path: `/deployments/${readyDep.id}` },
  { slug: "deployment-ready-menu", path: `/deployments/${readyDep.id}`, action: "deployment-menu" },
  { slug: "deployment-ready-runtime", path: `/deployments/${readyDep.id}`, action: "runtime-tab" },
  { slug: "deployment-running", path: `/deployments/${runningDep.id}` },
  { slug: "deployment-failed", path: `/deployments/${failedDep.id}` },
  { slug: "deployments", path: "/deployments" },
  { slug: "deployments-timeline", path: "/deployments", action: "timeline" },
  { slug: "activity", path: "/activity" },
  { slug: "usage", path: "/usage" },
  { slug: "notifications", path: "/notifications" },
  { slug: "teams", path: "/teams" },
  { slug: "team", path: `/teams/${teamId}` },
  { slug: "team-members", path: `/teams/${teamId}#team-members` },
  { slug: "team-invites", path: `/teams/${teamId}#team-invites` },
  { slug: "team-general", path: `/teams/${teamId}#team-general` },
  { slug: "team-storage", path: `/teams/${teamId}#team-storage` },
  { slug: "team-cloudflare", path: `/teams/${teamId}#team-cloudflare` },
  { slug: "team-kern", path: `/teams/${teamId}#team-kern` },
  { slug: "team-webhooks", path: `/teams/${teamId}#team-webhooks` },
  { slug: "team-audit", path: `/teams/${teamId}#team-audit` },
  { slug: "settings", path: "/settings" },
  { slug: "settings-keys", path: "/settings#account-keys" },
  { slug: "settings-git", path: "/settings#account-git" },
  { slug: "settings-github", path: "/settings#account-github" },
  { slug: "settings-allowlist", path: "/settings#account-allowlist" },
  { slug: "settings-jobs", path: "/settings#account-jobs" },
  { slug: "settings-nodes", path: "/settings#account-nodes" },
  { slug: "settings-dependencies", path: "/settings#account-dependencies" },
  { slug: "settings-system", path: "/settings#account-system" },
  { slug: "docs", path: "/docs" },
  { slug: "project-overview", path: `/projects/${projectId}` },
  { slug: "project-deployments", path: `/projects/${projectId}?tab=deployments` },
  { slug: "project-logs", path: `/projects/${projectId}?tab=logs` },
  { slug: "project-analytics", path: `/projects/${projectId}?tab=analytics` },
  { slug: "project-speed", path: `/projects/${projectId}?tab=speed` },
  { slug: "project-domains", path: `/projects/${projectId}?tab=domains` },
  { slug: "project-environment", path: `/projects/${projectId}?tab=environment` },
  { slug: "project-redirects", path: `/projects/${projectId}?tab=redirects` },
  { slug: "project-cron", path: `/projects/${projectId}?tab=cron` },
  { slug: "project-services", path: `/projects/${projectId}?tab=services` },
  { slug: "project-webhooks", path: `/projects/${projectId}?tab=webhooks` },
  { slug: "project-settings", path: `/projects/${projectId}?tab=settings` },
  { slug: "palette", path: "/", action: "palette" },
  { slug: "404", path: "/nope" },
  ...(inviteId ? [{ slug: "invite", path: `/invites/${inviteId}` }] : []),
];
const PUBLIC = [
  { slug: "login", path: "/login", desktopHeight: 740 },
  { slug: "status", path: "/status/storefront" },
];

// --- CDP client --------------------------------------------------------------
function launchChrome(userDataDir) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--disable-extensions", "--disable-background-networking", "--hide-scrollbars",
    "--disable-features=IsolateOrigins,site-per-process,TranslateUI", "--disable-site-isolation-trials",
    "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "about:blank",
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
    this.onEvent = null;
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
        if (msg.method === "Fetch.requestPaused" && this.onEvent) {
          Promise.resolve(this.onEvent(msg.sessionId, msg.params)).catch(() => {});
        }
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

// --- fetch interception (demo preview sites + sparse demo responses) ----------
async function onRequestPaused(sessionId, params, depsById) {
  const { requestId, request } = params;
  const url = new URL(request.url);
  const pathname = url.pathname;
  const fulfill = (status, contentType, body) => cdp.send("Fetch.fulfillRequest", {
    requestId,
    responseCode: status,
    responseHeaders: [
      { name: "content-type", value: contentType },
      { name: "access-control-allow-origin", value: "*" },
      { name: "cache-control", value: "no-store" },
    ],
    body: Buffer.isBuffer(body) ? body.toString("base64") : Buffer.from(body, "utf8").toString("base64"),
  }, sessionId).catch(() => {});
  const json = (value) => fulfill(200, "application/json", JSON.stringify(value));

  if (url.hostname.endsWith("example.com")) {
    if (pathname.includes("favicon")) return fulfill(404, "text/plain", "");
    const label = url.hostname.split(".")[0];
    const dep = depsById.get(label);
    const name = dep ? dep.project_name : PROJECT_NAMES.find((n) => label.startsWith(n)) || "storefront";
    return fulfill(200, "text/html; charset=utf-8", mockPage(name, dep ? dep.environment_id !== "prod" : false));
  }
  if (pathname.startsWith("/api/v1/deployments/")) {
    const preview = pathname.match(/^\/api\/v1\/deployments\/([^/]+)\/preview$/);
    if (preview && request.method === "GET") {
      const id = preview[1];
      return json({ embeddable: true, probed: true, iframe_url: `https://${id}.example.com/`, status: 200, content_type: "text/html" });
    }
    const detail = pathname.match(/^\/api\/v1\/deployments\/([^/]+)$/);
    if (detail && request.method === "GET" && detail[1] === readyDep.id) {
      const r = await fetch(BASE + pathname, { headers: { cookie: COOKIE } });
      if (r.ok) {
        const d = await r.json();
        d.computed_status = "running";
        d.container_status = "running";
        d.branch = "winter-hero";
        d.commit_meta = { ...(d.commit_meta || {}), message: "New winter front page", author: "maya", author_name: "Maya Lind" };
        return json(d);
      }
    }
  }
  if (pathname === "/api/v1/admin/system" && request.method === "GET") {
    return json({
      images: { count: 14, size: 6657199309 },
      containers: { count: 9, size: 0 },
      volumes: { count: 4, size: 734003200 },
      build_cache: { count: 31, size: 2147483648 },
    });
  }
  if (pathname === "/api/v1/admin/dependencies" && request.method === "GET") {
    const r = await fetch(BASE + pathname, { headers: { cookie: COOKIE } });
    if (r.ok) {
      const d = await r.json();
      if (d.summary) { d.summary.docker_ms = 6; d.summary.docker_version = "27.3.1"; d.summary.traefik_up = true; }
      for (const it of d.items || []) if (it.id === "docker" || it.id === "traefik") it.status = "active";
      return json(d);
    }
  }
  if (/^\/api\/v1\/teams\/[^/]+\/cloudflare$/.test(pathname) && request.method === "GET") {
    const r = await fetch(BASE + pathname + url.search, { headers: { cookie: COOKIE } });
    if (r.ok) {
      const d = await r.json();
      if (d.connected) return json({ ...d, container_status: "running" });
      return json(d);
    }
  }
  return cdp.send("Fetch.continueRequest", { requestId }, sessionId).catch(() => {});
}

// --- tab helpers -------------------------------------------------------------
async function evalJS(cdp, sid, expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid);
  if (res.exceptionDetails) throw new Error(`JS error: ${res.exceptionDetails.text}`);
  return res.result?.value;
}

async function openTab(cdp, { width, height, dpr, mobile, dark, auth, cookie }) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Network.enable", {}, sessionId);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile }, sessionId);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: dark ? "dark" : "light" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  }, sessionId);
  if (mobile) await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sessionId);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `try { localStorage.setItem("runway-theme", ${JSON.stringify(dark ? "dark" : "light")}); } catch (e) {}`,
  }, sessionId);
  if (auth) await cdp.send("Network.setExtraHTTPHeaders", { headers: { cookie } }, sessionId);
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*", requestStage: "Request" }],
  }, sessionId);
  return { targetId, sessionId };
}

async function settle(cdp, sid, { minMs = 500, maxMs = 12000, extraMs = 0 } = {}) {
  await evalJS(cdp, sid, `document.fonts?.ready?.then(() => true) ?? true`).catch(() => {});
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const state = await evalJS(cdp, sid, `(() => {
      const sk = [...document.querySelectorAll('.skeleton')].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      const fading = [...document.querySelectorAll('iframe')].some((f) => {
        const r = f.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0)) return false;
        let p = f.parentElement;
        while (p) { if (p.classList.contains('opacity-0')) return true; p = p.parentElement; }
        return false;
      });
      return { sk, fading, blank: (document.body?.innerText || "").trim().length < 8 };
    })()`).catch(() => ({ sk: false, fading: false, blank: false }));
    if (!state.sk && !state.fading && !state.blank && Date.now() - start >= minMs) break;
    await sleep(110);
  }
  await sleep(250 + extraMs);
}

async function runAction(cdp, sid, action) {
  if (!action) return;
  if (action === "timeline") {
    await evalJS(cdp, sid, `(() => { const b = [...document.querySelectorAll('[role="radio"]')].find((x) => x.textContent.trim() === "Timeline"); if (!b) throw new Error("Timeline toggle missing"); b.click(); return true; })()`);
    await sleep(450);
  } else if (action === "palette") {
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, nativeVirtualKeyCode: 75, modifiers: 2 }, sid);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, nativeVirtualKeyCode: 75, modifiers: 2 }, sid);
    await sleep(500);
    await evalJS(cdp, sid, `(() => { if (!document.querySelector('[role="dialog"]')) throw new Error("palette did not open"); return true; })()`);
    await sleep(250);
  } else if (action === "deployment-menu") {
    await evalJS(cdp, sid, `(() => { const b = document.querySelector('button[aria-label="Deployment actions"]'); if (!b) throw new Error("actions menu missing"); b.click(); return true; })()`);
    await sleep(350);
  } else if (action === "runtime-tab") {
    await evalJS(cdp, sid, `(() => { const b = [...document.querySelectorAll('[role="tab"]')].find((x) => x.textContent.includes("Runtime")); if (!b) throw new Error("Runtime tab missing"); b.click(); return true; })()`);
    await sleep(350);
  }
}

async function navigate(cdp, sid, url) {
  const loaded = cdp.waitEvent(sid, "Page.loadEventFired", 4000).catch(() => null);
  await cdp.send("Page.navigate", { url }, sid);
  await Promise.race([loaded, sleep(900)]);
  await settle(cdp, sid);
  if (url.includes("#")) await sleep(450);
}

async function shot(cdp, sid, filename) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sid);
  fs.writeFileSync(path.join(RAW_DIR, filename), Buffer.from(data, "base64"));
  process.stdout.write(`raw ${filename}\n`);
}

// --- main --------------------------------------------------------------------
const depsById = new Map(deps.map((d) => [d.id, d]));
let cdp;
let proc;
let userDataDir;
const failures = [];

async function main() {
  await primeProfileDir();
  userDataDir = fs.mkdtempSync(path.join(profileBase, "chrome-"));
  const launched = await launchChrome(userDataDir);
  proc = launched.proc;
  cdp = new CDP(launched.wsUrl);
  cdp.onEvent = (sessionId, params) => onRequestPaused(sessionId, params, depsById);

  const batches = [];
  for (const theme of THEMES) {
    for (const viewport of VIEWPORTS) {
      const width = viewport === "mobile" ? 390 : 1440;
      const height = viewport === "mobile" ? 844 : 900;
      const mobile = viewport === "mobile";
      const suffix = mobile ? "-mobile" : "";
      batches.push({ theme, viewport, width, height, mobile, suffix });
    }
  }

  for (const batch of batches) {
    const { theme, width, height, mobile, suffix } = batch;
    const dark = theme === "dark";
    const jobs = [];
    for (const p of DESKTOP) {
      if (ONLY.length && !ONLY.includes(p.slug)) continue;
      jobs.push({ ...p, auth: true });
    }
    for (const p of PUBLIC) {
      if (ONLY.length && !ONLY.includes(p.slug)) continue;
      jobs.push({ ...p, auth: false });
    }
    // One tab per worker; public routes keep their own cookie-less tab.
    const workers = Array.from({ length: CONCURRENCY }, async (_, i) => {
      const tabs = {
        auth: await openTab(cdp, { width, height, dpr: 2, mobile, dark, auth: true, cookie: COOKIE }),
        public: await openTab(cdp, { width, height, dpr: 2, mobile, dark, auth: false }),
      };
      try {
        for (let j = i; j < jobs.length; j += CONCURRENCY) {
          const job = jobs[j];
          const tab = tabs[job.auth ? "auth" : "public"];
          try {
            await cdp.send("Page.bringToFront", {}, tab.sessionId);
            const h = !mobile && job.desktopHeight ? job.desktopHeight : height;
            if (h !== height) await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: h, deviceScaleFactor: 2, mobile }, tab.sessionId);
            await navigate(cdp, tab.sessionId, BASE + job.path);
            await runAction(cdp, tab.sessionId, job.action);
            await settle(cdp, tab.sessionId, { minMs: 150, extraMs: 0 });
            await shot(cdp, tab.sessionId, `${job.slug}-${theme}${suffix}.png`);
            const overflow = await evalJS(cdp, tab.sessionId, `document.documentElement.scrollWidth - innerWidth`).catch(() => 0);
            if (overflow > 1) failures.push(`${job.slug}-${theme}${suffix}: horizontal overflow ${overflow}px`);
            if (h !== height) await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile }, tab.sessionId);
          } catch (e) {
            failures.push(`${job.slug}-${theme}${suffix}: ${e.message.split("\n")[0]}`);
            process.stdout.write(`FAIL ${job.slug}-${theme}${suffix}: ${e.message.split("\n")[0]}\n`);
          }
        }
      } finally {
        for (const tab of Object.values(tabs)) await cdp.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => {});
      }
    });
    await Promise.all(workers);
  }
}

try {
  await main();
} finally {
  try { cdp?.close(); } catch {}
  try { proc?.kill("SIGTERM"); } catch {}
  await Promise.race([new Promise((r) => proc?.once("exit", r)), sleep(1000)]);
  try { if (proc && proc.exitCode === null) proc.kill("SIGKILL"); } catch {}
  if (userDataDir) { try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {} }
}
if (failures.length) {
  console.error(`\n${failures.length} capture problem(s):`);
  for (const f of failures) console.error(" - " + f);
  process.exitCode = 1;
} else {
  console.log(`\ncaptured ${THEMES.length * VIEWPORTS.length} batches into ${RAW_DIR}`);
}
