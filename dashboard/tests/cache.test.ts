import assert from "node:assert/strict";
import test from "node:test";
import { dedupe, fetchCached, invalidate, peek } from "../src/lib/cache.ts";

test("invalidation starts a new read and prevents an older response from overwriting it", async () => {
  const project = "/api/v1/projects/project-one";
  const prior = Promise.withResolvers<string>();
  const stale = fetchCached(project, () => dedupe(`get:${project}`, () => prior.promise));

  invalidate("/api/v1/projects");
  const fresh = fetchCached(project, () => dedupe(`get:${project}`, async () => "updated"));
  prior.resolve("old");

  assert.equal(await fresh, "updated");
  assert.equal(await stale, "old");
  assert.equal(peek(project), "updated");
});

test("simultaneous reads of the same key share one request", async () => {
  const deployment = "/api/v1/deployments/deployment-one";
  const first = fetchCached(deployment, async () => "ready");
  const second = fetchCached(deployment, async () => "unexpected second request");

  assert.equal(second, first);
  assert.equal(await second, "ready");
});
