# @tdvorakdev/runway-kit

Zero-dependency TypeScript SDK for Runway managed app primitives
(`/_runway/config`, `/_runway/kv/*`, `/_runway/blob/*`). Native `fetch`
only; works in browsers, Node 18+, and bundlers.

```ts
import { createRunwayClient } from "@tdvorakdev/runway-kit";

// Server-side (rk_ secret from RUNWAY_SERVICE_TOKEN):
const rk = createRunwayClient({ token: process.env.RUNWAY_SERVICE_TOKEN });
await rk.kv.put("profile/42", JSON.stringify({ name: "Ada" }), {
  contentType: "application/json",
});
const raw = await rk.kv.get("profile/42");

// Browser-side: omit token to use the publishable rkp_ from /_runway/config.
// Publishable tokens only reach the public/ namespace.
const rkp = createRunwayClient();
const { key, url } = await rkp.blob.upload(file, { visibility: "public", name: file.name });
```

`baseUrl` defaults to same-origin (`""`). Errors throw `RunwayError` with
`code`, `status`, and `message` from the service-plane envelope
`{ error: { code, message } }`.

See `docs/service-plane.md` for token classes, quotas, and limits.
