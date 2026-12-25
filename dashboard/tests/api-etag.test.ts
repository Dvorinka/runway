import assert from "node:assert/strict";
import test from "node:test";
import { api } from "../src/lib/api.ts";
import { fetchCached, getEtag, invalidate, setCache, setEtag } from "../src/lib/cache.ts";

const KEY = "/api/v1/projects";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("GET sends If-None-Match and a 304 preserves the exact cached object", async () => {
  invalidate();
  let calls = 0;
  let seenConditional: string | null = null;
  const payload = { projects: [{ id: "p1", name: "demo" }] };
  globalThis.fetch = async (_input, init) => {
    calls++;
    const headers = new Headers(init?.headers);
    if (calls === 1) return jsonResponse(payload, 200, { etag: 'W/"v1"' });
    seenConditional = headers.get("if-none-match");
    return new Response(null, { status: 304, headers: { etag: 'W/"v1"' } });
  };

  const first = await fetchCached(KEY, () => api.projects(), { ttl: 0 });
  assert.equal(first.projects[0].id, "p1");
  assert.equal(getEtag(KEY), 'W/"v1"');

  const second = await fetchCached(KEY, () => api.projects(), { ttl: 0 });
  assert.equal(seenConditional, 'W/"v1"');
  assert.equal(second, first, "304 must return the cached reference");
  assert.equal(calls, 2);
});

test("a 304 without a cached body retries unconditionally", async () => {
  invalidate();
  let calls = 0;
  const payload = { projects: [{ id: "p2", name: "fresh" }] };
  globalThis.fetch = async (_input, init) => {
    calls++;
    const headers = new Headers(init?.headers);
    if (calls === 1) return new Response(null, { status: 304 });
    assert.equal(headers.get("if-none-match"), null);
    return jsonResponse(payload, 200, { etag: 'W/"new"' });
  };
  setEtag(KEY, 'W/"old"');
  const res = await fetchCached(KEY, () => api.projects(), { ttl: 0 });
  assert.equal(res.projects[0].name, "fresh");
  assert.equal(calls, 2);
  assert.equal(getEtag(KEY), 'W/"new"');
});

test("mutation invalidation clears cached ETags", async () => {
  invalidate();
  const depKey = "/api/v1/deployments/d1";
  setCache(depKey, { id: "d1" });
  setEtag(depKey, 'W/"dep"');
  globalThis.fetch = async () => jsonResponse({ id: "d1", public_inspect: true });
  await api.patchDeployment("d1", { public_inspect: true });
  assert.equal(getEtag(depKey), undefined);
});
