import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decideFrame, decideSiteFrame, parseHttpUrl, UNTRUSTED_FRAME_SANDBOX } from "../src/lib/preview.ts";

const DASH = { protocol: "https:", hostname: "runway.example.com" };

test("parseHttpUrl rejects malformed and non-http URLs", () => {
  for (const bad of [
    "",
    "not a url",
    "http://[::1",
    "javascript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://example.com/site",
    "//example.com/site",
    null,
    undefined,
  ]) {
    assert.equal(parseHttpUrl(bad), null, String(bad));
  }
  assert.equal(parseHttpUrl("https://site.example.com/a")?.href, "https://site.example.com/a");
  assert.equal(parseHttpUrl("http://localhost:4321/")?.href, "http://localhost:4321/");
});

test("same-host deployment URLs are never framed", () => {
  const same = decideFrame("https://runway.example.com/deploy", { dashboard: DASH });
  assert.equal(same.ok, false);
  if (!same.ok) {
    assert.equal(same.code, "same_host");
    assert.equal(same.openUrl, "https://runway.example.com/deploy");
  }
  const other = decideFrame("https://abc123.deploy.example.com/", { dashboard: DASH });
  assert.equal(other.ok, true);
  if (other.ok) {
    assert.equal(other.src, "https://abc123.deploy.example.com/");
    assert.equal(other.sandbox, "");
    assert.equal(other.sandbox, UNTRUSTED_FRAME_SANDBOX);
  }
});

test("mixed content is blocked on an HTTPS dashboard", () => {
  const blocked = decideFrame("http://site.example.com/", {
    dashboard: { protocol: "https:", hostname: "runway.example.com" },
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, "mixed_content");
  const local = decideFrame("http://site.example.com/", {
    dashboard: { protocol: "http:", hostname: "localhost" },
  });
  assert.equal(local.ok, true);
});

test("script-dependent sites get an explicit Open site fallback, never allow-scripts + allow-same-origin", () => {
  const decision = decideFrame("https://vite.example.com/", { scripts: true, dashboard: DASH });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.code, "scripts");
    assert.equal(decision.openUrl, "https://vite.example.com/");
  }
  const safe = decideFrame("https://vite.example.com/", { dashboard: DASH });
  assert.equal(safe.ok, true);
  if (safe.ok) {
    assert.equal(safe.sandbox, "");
    assert.doesNotMatch(safe.sandbox, /allow-scripts|allow-same-origin/);
  }
});

test("malformed probe URLs fall back to the deployment URL, and fail closed when both are bad", () => {
  const fallback = decideSiteFrame("http://[::1", "https://site.example.com/", { dashboard: DASH });
  assert.equal(fallback.ok, true);
  if (fallback.ok) assert.equal(fallback.src, "https://site.example.com/");
  const bothBad = decideSiteFrame("javascript:alert(1)", "not a url", { dashboard: DASH });
  assert.equal(bothBad.ok, false);
  if (!bothBad.ok) assert.equal(bothBad.code, "invalid");
  const sameHostProbe = decideSiteFrame("https://runway.example.com/x", "https://site.example.com/", {
    dashboard: DASH,
  });
  assert.equal(sameHostProbe.ok, false);
  if (!sameHostProbe.ok) assert.equal(sameHostProbe.code, "same_host");
});

test("SiteThumb and LivePreview share the preview policy and never combine script and same-origin sandbox flags", () => {
  const thumb = readFileSync(new URL("../src/components/SiteThumb.tsx", import.meta.url), "utf8");
  const live = readFileSync(new URL("../src/components/LivePreview.tsx", import.meta.url), "utf8");
  for (const src of [thumb, live]) {
    assert.match(src, /@\/lib\/preview/);
    assert.doesNotMatch(src, /allow-scripts|allow-same-origin/);
    assert.doesNotMatch(src, /sandbox="allow/);
  }
});
