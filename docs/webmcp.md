# WebMCP recipe (browser-agent tools from `api/`)

WebMCP is an experimental browser standard that lets a page expose tools
to an agent running in the same browser (`navigator.modelContext` /
`document.modelContext`). Runway adds no platform code for it: an `api/`
handler is already a same-origin HTTP endpoint, and the page can register
a thin wrapper. This recipe keeps the tool surface app-authored, which is
where it belongs.

## 1. Write a normal `api/` handler

`api/search.js` (Node contract used by Runway's functions shim):

```js
export default async function handler(req, res) {
  const q = String(req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "query required" });
  const hits = await search(q); // your code
  res.status(200).json({ hits });
}
```

The same file can use the Web-API contract (`export default async (req)
=> new Response(...)`) — both are supported by the dispatcher.

## 2. Register the tool on a page

Put this in a client script (only when `navigator.modelContext` or
`document.modelContext` exists):

```html
<script type="module">
  const ctx = globalThis.navigator?.modelContext ?? globalThis.document?.modelContext;
  if (ctx?.registerTool) {
    ctx.registerTool({
      name: "search_site",
      description: "Search this site's published content.",
      inputSchema: {
        type: "object",
        required: ["q"],
        properties: { q: { type: "string", description: "Search query" } }
      },
      async execute({ q }) {
        const r = await fetch("/api/search?q=" + encodeURIComponent(q));
        if (!r.ok) throw new Error("search failed: " + r.status);
        return await r.json();
      }
    });
  }
</script>
```

## 3. Call the same handler from a Runway-hosted agent

Runway's own MCP endpoint (`POST /api/mcp`) is separate from WebMCP.
Agents that call Runway over HTTP should use the REST surface (or the
`api/` endpoint directly with a scoped `ak_` key); agents inside the
browser use the registered WebMCP tool.

## Notes

- Keep `execute` small and validate input; the browser agent runs on the
  user's behalf, so the tool inherits the user's session and page origin.
- Do not expose secrets through `api/` responses; server-side secrets
  belong in env vars (`RUNWAY_SERVICE_TOKEN`, `runway env set`).
- `navigator.modelContext` is experimental — feature-detect and fail
  open (hide the tool) when absent.
