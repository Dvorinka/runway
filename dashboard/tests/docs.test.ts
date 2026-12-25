import assert from "node:assert/strict";
import test from "node:test";
import { resolveDocHref, slugAnchor, slugFromPath, splitLlmsFull } from "../src/lib/docs.ts";

test("splitLlmsFull ignores horizontal rules inside page bodies", () => {
  const raw = [
    "# docs/README.md",
    "",
    "# Runway docs",
    "",
    "---",
    "",
    "Body with a rule.",
    "",
    "---",
    "",
    "# docs/agents/playbook.md",
    "",
    "# Playbook",
    "",
    "---",
    "",
    "More body.",
    "",
    "---",
    "",
  ].join("\n");
  const pages = splitLlmsFull(raw);
  assert.equal(pages.size, 2);
  assert.match(pages.get("docs/README.md") ?? "", /Body with a rule\./);
  assert.match(pages.get("docs/agents/playbook.md") ?? "", /More body\./);
  assert.doesNotMatch(pages.get("docs/README.md") ?? "", /Playbook/);
});

test("slug helpers match backend anchors", () => {
  assert.equal(slugFromPath("docs/user/README.md"), "user--README");
  assert.equal(slugFromPath("./docs/external-dependencies.md"), "external-dependencies");
  assert.equal(slugAnchor("Core Web Vitals & You"), "core-web-vitals-you");
});

test("resolveDocHref handles internal docs, anchors, external and GitHub fallback", () => {
  const known = ["docs/README.md", "docs/self-hosting.md", "docs/agents/playbook.md"];
  assert.deepEqual(resolveDocHref("self-hosting.md", "docs/README.md", known), {
    kind: "doc",
    slug: "self-hosting",
  });
  assert.deepEqual(resolveDocHref("agents/playbook.md#limits", "docs/README.md", known), {
    kind: "doc",
    slug: "agents--playbook",
    hash: "#limits",
  });
  assert.deepEqual(resolveDocHref("#install", "docs/README.md", known), {
    kind: "hash",
    hash: "#install",
  });
  assert.deepEqual(resolveDocHref("https://example.com/x", "docs/README.md", known), {
    kind: "external",
    href: "https://example.com/x",
  });
  assert.deepEqual(resolveDocHref("../ROADMAP.md", "docs/README.md", known), {
    kind: "external",
    href: "https://github.com/Dvorinka/runway/blob/main/ROADMAP.md",
  });
  assert.equal(resolveDocHref("javascript:alert(1)", "docs/README.md", known), null);
});
