import assert from "node:assert/strict";
import { test } from "node:test";
import { createRunwayClient, RunwayError } from "../index.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("sends bearer auth and reads kv entries", async () => {
  const calls = [];
  const client = createRunwayClient({
    baseUrl: "https://app.example.com/",
    token: "rk_secret",
    async fetch(url, init) {
      calls.push({ url: String(url), init });
      if (init.method === "GET" && String(url).endsWith("/_runway/kv/a/b")) {
        return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
      }
      return new Response(null, { status: 204 });
    },
  });
  const value = await client.kv.get("a/b");
  assert.equal(value, "ok");
  assert.equal(calls[0].url, "https://app.example.com/_runway/kv/a/b");
  assert.equal(calls[0].init.headers.get("authorization"), "Bearer rk_secret");
  await client.kv.put("a/b", "new", { contentType: "text/plain" });
  assert.equal(calls[1].init.method, "PUT");
  assert.equal(calls[1].init.headers.get("content-type"), "text/plain");
});

test("blob upload targets public vs private and builds url", async () => {
  const calls = [];
  const client = createRunwayClient({
    baseUrl: "https://app.example.com",
    token: "rk_secret",
    async fetch(url, init) {
      calls.push({ url: String(url), init });
      if (String(url).includes("/_runway/blob?") && init.method === "PUT") {
        return jsonResponse(
          { key: "public/abc", url: "https://app.example.com/_runway/blob/public/abc", size: 3, contentType: "image/png" },
          201,
        );
      }
      return new Response(null, { status: 204 });
    },
  });
  const uploaded = await client.blob.upload(new Uint8Array([1, 2, 3]), {
    visibility: "public",
    name: "photo.png",
    contentType: "image/png",
  });
  assert.equal(uploaded.key, "public/abc");
  assert.ok(calls[0].url.includes("visibility=public"));
  assert.ok(calls[0].url.includes("name=photo.png"));
  assert.equal(calls[0].init.method, "PUT");
  assert.equal(calls[0].init.headers.get("authorization"), "Bearer rk_secret");
  assert.equal(client.blob.url("public/abc"), "https://app.example.com/_runway/blob/public/abc");
  await client.blob.del("public/abc");
  assert.equal(calls[1].init.method, "DELETE");
});

test("throws structured error shape from service plane", async () => {
  const client = createRunwayClient({
    baseUrl: "",
    token: "rkp_public",
    async fetch() {
      return jsonResponse({ error: { code: "quota_exceeded", message: "kv full" } }, 413);
    },
  });
  await assert.rejects(
    () => client.kv.put("public/x", "v"),
    (err) => err instanceof RunwayError && err.code === "quota_exceeded" && err.status === 413 && err.message === "kv full",
  );
});

test("falls back to publishable token from /_runway/config", async () => {
  const calls = [];
  const client = createRunwayClient({
    baseUrl: "",
    async fetch(url, init) {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/_runway/config")) {
        return jsonResponse({ publicToken: "rkp_from_config", services: { blob: true, kv: true } });
      }
      return jsonResponse({ entries: [], nextCursor: null });
    },
  });
  const list = await client.kv.list({ prefix: "public/" });
  assert.deepEqual(list, { entries: [], nextCursor: null });
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[1].init.headers.get("authorization"), "Bearer rkp_from_config");
});

test("missing kv key returns null instead of throwing", async () => {
  const client = createRunwayClient({
    baseUrl: "https://app.example.com",
    token: "rk_secret",
    async fetch() {
      return jsonResponse({ error: { code: "not_found", message: "missing" } }, 404);
    },
  });
  assert.equal(await client.kv.get("public/missing"), null);
});

test("parses string error shape and non-JSON error body", async () => {
  const stringErr = createRunwayClient({
    baseUrl: "",
    token: "rkp_public",
    async fetch() {
      return jsonResponse({ error: "quota hit", code: "quota_exceeded" }, 429);
    },
  });
  await assert.rejects(
    () => stringErr.kv.put("public/x", "v"),
    (err) => err instanceof RunwayError && err.code === "quota_exceeded" && err.message === "quota hit" && err.status === 429,
  );
  const plainErr = createRunwayClient({
    baseUrl: "",
    token: "rkp_public",
    async fetch() {
      return new Response("gateway down", { status: 502 });
    },
  });
  await assert.rejects(
    () => plainErr.kv.del("public/x"),
    (err) => err instanceof RunwayError && err.code === "error" && err.status === 502 && err.message === "HTTP 502",
  );
});

test("blob upload defaults to private and forwards Blob content type", async () => {
  const calls = [];
  const client = createRunwayClient({
    baseUrl: "",
    token: "rk_secret",
    async fetch(url, init) {
      calls.push({ url: String(url), init });
      return jsonResponse({ key: "private/x", url: "/_runway/blob/private/x", size: 2, contentType: "text/plain" }, 201);
    },
  });
  const blob = new Blob(["hi"], { type: "text/plain" });
  await client.blob.upload(blob);
  assert.ok(calls[0].url.includes("visibility=private"));
  assert.equal(calls[0].init.headers.get("content-type"), "text/plain");
});

test("encodePath escapes reserved characters and concurrent public-token reads share config", async () => {
  const calls = [];
  const client = createRunwayClient({
    baseUrl: "",
    async fetch(url, init) {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/_runway/config")) {
        return jsonResponse({ publicToken: "rkp_shared", services: { blob: true, kv: true } });
      }
      if (String(url).includes("/_runway/kv/")) {
        return new Response("ok", { status: 200 });
      }
      return jsonResponse({ entries: [], nextCursor: null });
    },
  });
  await Promise.all([client.kv.get("a/b?c#d e"), client.kv.get("other")]);
  assert.equal(calls.filter((c) => c.url.endsWith("/_runway/config")).length, 1);
  const kvUrl = calls.find((c) => c.url.includes("/_runway/kv/")).url;
  assert.ok(kvUrl.includes("/_runway/kv/a/b%3Fc%23d%20e"));
});
