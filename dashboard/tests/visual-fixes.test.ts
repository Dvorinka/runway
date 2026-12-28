import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  decideFrame,
  siteThumbFallback,
  siteThumbPad,
} from "../src/lib/preview.ts";
import { stageLogPrefix } from "../src/lib/run.ts";


const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const src = (name: string) => read(`../src/${name}`);
const backend = (name: string) => read(`../../crates/api/src/${name}`);
const DASH = { protocol: "https:", hostname: "runway.example.com" };

test("SiteThumb padding clears the split slant plus scaled page gutter", () => {
  const height = 436;
  const run = height * 0.3424;
  for (const thumbWidth of [480, 620, 800, 1000]) {
    const pad = siteThumbPad(height, thumbWidth, 1280);
    const scale = (thumbWidth - pad) / 1280;
    const contentLeft = pad + 32 * scale;
    assert.ok(pad >= run, `${thumbWidth}: pad ${pad} must clear run ${run}`);
    assert.ok(
      contentLeft > run,
      `${thumbWidth}: content at ${contentLeft} must clear ${run}`,
    );
    assert.ok(pad < thumbWidth * 0.45, `${thumbWidth}: over-padded ${pad}`);
  }
  const overview = src("pages/project/overview.tsx");
  assert.match(
    overview,
    /slantHeight=\{wide && device === "desktop" \? 436 : null\}/,
  );
  const card = src("components/ProjectCard.tsx");
  assert.match(card, /slantHeight=\{height\}/);
  const thumb = src("components/SiteThumb.tsx");
  assert.doesNotMatch(thumb, /pad=\{/);
});

test("fallback OG image is CSP-bounded and loaded without a referrer", () => {
  const policy = backend("lib.rs")
    .split("\n")
    .find((line) => line.includes("style-src 'self'"));
  assert.ok(policy, "dashboard CSP line present");
  assert.match(policy!, /img-src 'self' data: https: http:;/);
  assert.doesNotMatch(policy!, /img-src \*/);
  const live = src("components/LivePreview.tsx");
  const img = live.slice(live.indexOf("<img"), live.indexOf("/>", live.indexOf("<img")) + 2);
  assert.match(img, /referrerPolicy="no-referrer"/);
  assert.match(live, /parseHttpUrl\(og\?\.og\?\.image\)/);
});

test("deployment details close the definition list before public details", () => {
  const dep = src("pages/Deployment.tsx");
  const dlStart = dep.indexOf('<dl className="space-y-5">');
  const dlEnd = dep.indexOf("</dl>", dlStart);
  const manifest = dep.indexOf('data-testid="flight-manifest"');
  assert.ok(dlStart >= 0, "details definition list present");
  assert.ok(dlEnd > dlStart, "definition list closes");
  assert.ok(manifest > dlEnd, "public details block sits outside <dl>");
});

test("empty project overview renders one primary deploy action", () => {
  const project = src("pages/Project.tsx");
  const overview = src("pages/project/overview.tsx");
  assert.match(project, /const emptyOverview/);
  assert.match(project, /\{!emptyOverview && <DeployButton project=\{project\} \/>\}/);
  assert.equal((project.match(/<DeployButton\b/g) ?? []).length, 1);
  assert.equal((overview.match(/<DeployButton\b/g) ?? []).length, 1);
});

test("Popover triggers include visible names for account and project switchers", () => {
  const popover = src("components/Popover.tsx");
  assert.doesNotMatch(popover, /triggerLabel/);
  const button = popover.slice(
    popover.indexOf("<button"),
    popover.indexOf(">", popover.indexOf("<button")) + 1,
  );
  assert.doesNotMatch(button, /aria-label=/);
  assert.match(popover, /role="dialog"\s+aria-label=\{label\}/);
  const layout = src("components/Layout.tsx");
  assert.doesNotMatch(layout, /triggerLabel=/);
  assert.match(layout, /<span className="sr-only">Account menu: <\/span>/);
  assert.match(layout, /<span className="sr-only">Switch project: <\/span>/);
  assert.match(layout, /\{collapsed && <span className="sr-only">\{name\}<\/span>\}/);
  assert.match(
    layout,
    /\{collapsed && <span className="sr-only">\{cur\?\.name \?\? "Project"\}<\/span>\}/,
  );
});

test("StageTrack accessible names include visible labels and durations", () => {
  assert.equal(stageLogPrefix("Queued"), "Show Queued logs: ");
  assert.equal(stageLogPrefix("Building"), "Show Building logs: ");
  assert.equal(stageLogPrefix("Ready"), "Show Ready logs: ");
  const track = src("components/viz/StageTrack.tsx");
  assert.doesNotMatch(track, /aria-label=\{stageAriaLabel/);
  assert.match(track, /<span className="sr-only">\{stageLogPrefix\(s\.label\)\}<\/span>/);
  assert.match(track, /\{visibleLabel\}/);
  assert.match(track, /\{took && <span className="font-normal text-muted-foreground tabular">\{took\}<\/span>\}/);
});

test("Connect config pre is keyboard focusable and labelled", () => {
  const connect = src("pages/Connect.tsx");
  const pre = connect.slice(connect.indexOf("<pre"), connect.indexOf("</pre>") + 6);
  assert.match(pre, /tabIndex=\{0\}/);
  assert.match(pre, /role="region"/);
  assert.match(pre, /aria-label=\{`\$\{config\.file\} configuration`\}/);
  assert.match(pre, /focus-visible:ring-2/);
});

test("SiteThumb fallback shows the blocking reason, status and open link", () => {
  const blocked = siteThumbFallback(null, {
    status: 200,
    content_type: "text/html; charset=utf-8",
    reason: "Blocked by X-Frame-Options: DENY",
  });
  assert.deepEqual(blocked, {
    reason: "Blocked by X-Frame-Options: DENY",
    status: 200,
    contentType: "text/html",
  });
  const scripts = siteThumbFallback(
    decideFrame("https://vite.example.com/", { scripts: true, dashboard: DASH }),
    { status: 200, content_type: "text/html" },
  );
  assert.equal(scripts.reason, "This site needs JavaScript to draw. Open it directly in a new tab.");
  const thumb = src("components/SiteThumb.tsx");
  assert.match(thumb, /const fallback = siteThumbFallback\(decision, probe\)/);
  assert.match(thumb, /\{fallback\.reason && <span>\{fallback\.reason\}<\/span>\}/);
  assert.match(thumb, /\{fallback\.status !== null &&/);
  assert.match(thumb, /Open site/);
});

test("Settings job failures use full text with readable wrapping and contrast", () => {
  const settings = src("pages/Settings.tsx");
  assert.doesNotMatch(settings, /text-stop\/80/);
  assert.doesNotMatch(settings, /j\.last_error\.length > 120/);
  assert.match(settings, /break-words text-stop/);
  assert.match(settings, /\{j\.last_error\}/);
});

test("Docker unavailable is a friendly structured state and legacy names are gone", () => {
  const admin = backend("routes/admin.rs");
  assert.match(admin, /fn docker_unavailable_payload/);
  assert.match(admin, /"available": false/);
  assert.match(admin, /"Docker is not reachable on this host"/);
  assert.match(admin, /"available": true/);
  assert.doesNotMatch(admin, /devpush_runners_remaining/);
  assert.doesNotMatch(admin, /\bMira\b/);

  const settings = src("pages/Settings.tsx");
  assert.match(settings, /data\.available === false/);
  assert.match(settings, /Docker is not reachable on this host\. Disk usage appears when the daemon is running\./);
  assert.doesNotMatch(settings, /devpush runners remaining/);
  assert.match(settings, /runtime base images remaining:/);

  const layout = src("components/Layout.tsx");
  assert.match(layout, /data\.available !== false/);
  assert.match(layout, /Docker is not reachable on this host/);

  const api = src("lib/api.ts");
  assert.match(api, /runner_images_remaining: number/);
  assert.match(api, /export interface AdminSystem/);
  assert.match(api, /available: boolean/);

  const cli = read("../../crates/cli/src/commands.rs");
  assert.match(cli, /s\["runner_images_remaining"\]/);
  assert.doesNotMatch(cli, /devpush_runners_remaining/);
});

test("deployment details expose the runway-* container name", () => {
  const dep = src("pages/Deployment.tsx");
  assert.match(dep, /label="Container"/);
  assert.match(dep, /dep\.container_name/);
  const api = src("lib/api.ts");
  assert.match(api, /container_name\?: string \| null/);
  const backend = read("../../crates/api/src/routes/deployments.rs");
  assert.match(backend, /"container_name": d\.container_name\(\)/);
});
