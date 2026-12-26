import assert from "node:assert/strict";
import test from "node:test";
import { MCP_CLIENTS, mcpConfig, TOKEN_PLACEHOLDER } from "../src/lib/connect.ts";

test("Connect config covers all five clients with valid JSON/TOML", () => {
  assert.deepEqual(MCP_CLIENTS.map((c) => c.id), ["claude", "codex", "cursor", "opencode", "vscode"]);
  for (const c of MCP_CLIENTS) {
    const out = mcpConfig(c.id, "https://runway.example.com/", "ak_testtoken");
    assert.equal(out.file, c.file);
    assert.match(out.code, /ak_testtoken/);
    assert.match(out.code, /https:\/\/runway\.example\.com/);
    assert.doesNotMatch(out.code, /[—–]/);
    assert.doesNotMatch(out.code, /\/\/$/);
    if (c.id !== "codex") {
      const parsed = JSON.parse(out.code);
      assert.ok(parsed);
    } else {
      assert.match(out.code, /^\[mcp_servers\.runway\]/);
      assert.match(out.code, /command = "runway"/);
    }
  }
  assert.match(mcpConfig("claude", "https://x.test", TOKEN_PLACEHOLDER).code, /your ak_ token/);
});
