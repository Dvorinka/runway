import assert from "node:assert/strict";
import test from "node:test";
import type { Deployment } from "../src/lib/api.ts";
import { clock, layoutStages, stageSpans, timeToX, typicalMs, xToTime } from "../src/lib/run.ts";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const dep = (more: Partial<Deployment> = {}): Deployment => ({
  id: "d",
  project_id: "p",
  environment_id: "prod",
  branch: "main",
  commit_sha: "abc",
  status: "completed",
  conclusion: "succeeded",
  container_status: null,
  created_at: iso(0),
  concluded_at: iso(33),
  ...more,
});
const secs = (spans: ReturnType<typeof stageSpans>) => spans?.map((s) => [s.key, (s.start - T0) / 1000, (s.end - T0) / 1000]);

test("stageSpans: stages meet, and the last one ends when it went live", () => {
  const marks = { prepare: iso(2), deploy: iso(25), finalize: iso(30), live: iso(32) };
  assert.deepEqual(secs(stageSpans(dep(), marks, T0)), [
    ["queued", 0, 2],
    ["prepare", 2, 25],
    ["deploy", 25, 30],
    ["finalize", 30, 32],
  ]);
});

test("stageSpans: a running stage ends now, later ones are absent", () => {
  const d = dep({ status: "prepare", conclusion: null, concluded_at: null });
  assert.deepEqual(secs(stageSpans(d, { prepare: iso(2) }, T0 + 10_000)), [
    ["queued", 0, 2],
    ["prepare", 2, 10],
  ]);
  assert.deepEqual(secs(stageSpans(d, {}, T0 + 10_000)), [["queued", 0, 10]]);
});

test("stageSpans: a finished deployment without markers has no scale", () => {
  assert.equal(stageSpans(dep(), {}, T0), null);
});

test("layoutStages: fills the width, keeps a minimum, and cuts a long queue short", () => {
  const spans = stageSpans(dep(), { prepare: iso(3600), deploy: iso(3690), finalize: iso(3699), live: iso(3700) }, T0)!;
  const segs = layoutStages(spans, 800, { min: 60, running: false, typical: null });
  const end = segs[3].x + segs[3].w;
  assert.ok(Math.abs(end - 800) < 0.01);
  assert.ok(segs.every((s) => s.w >= 60 && s.done === 1));
  assert.ok(segs[0].w < segs[1].w);
});

test("layoutStages: a running stage is filled as far as the usual time says", () => {
  const d = dep({ status: "prepare", conclusion: null, concluded_at: null });
  const segs = layoutStages(stageSpans(d, { prepare: iso(0) }, T0 + 10_000)!, 800, { min: 60, running: true, typical: 40_000 });
  assert.equal(segs[1].done, 0.25);
  assert.equal(segs[2].start, null);
});

test("timeToX and xToTime are each other's inverse", () => {
  const segs = layoutStages(stageSpans(dep(), { prepare: iso(2), deploy: iso(25), live: iso(32) }, T0)!, 700, {
    min: 60,
    running: false,
    typical: null,
  });
  for (const s of [0, 1, 2, 12.5, 26, 32]) assert.ok(Math.abs(xToTime(segs, timeToX(segs, T0 + s * 1000)) - (T0 + s * 1000)) < 1);
  assert.equal(timeToX(segs, T0 - 5000), 0);
});

test("typicalMs: the median of good ones, and only with enough of them", () => {
  const list = [10, 20, 90].map((s, i) => dep({ id: `x${i}`, concluded_at: iso(s) }));
  assert.equal(typicalMs(list, dep()), 20_000);
  assert.equal(typicalMs(list.slice(1), dep()), null);
  assert.equal(typicalMs([...list.slice(1), dep({ id: "f", conclusion: "failed" })], dep()), null);
});

test("clock", () => {
  assert.equal(clock(0.4), "<1s");
  assert.equal(clock(65), "1m 5s");
  assert.equal(clock(7800), "2h 10m");
});
