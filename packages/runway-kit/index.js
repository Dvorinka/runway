// runway-kit — zero-dependency client for the Runway service plane
// (`/_runway/config`, `/_runway/kv/*`, `/_runway/blob/*`). Native fetch only.

export class RunwayError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {number} status
   */
  constructor(message, code, status) {
    super(message);
    this.name = "RunwayError";
    this.code = code;
    this.status = status;
  }
}

function trimBase(baseUrl) {
  return (baseUrl || "").replace(/\/+$/, "");
}

async function readError(res) {
  const body = await res.json().catch(() => null);
  const err = body && typeof body === "object" ? (body.error ?? body) : null;
  if (err && typeof err === "object") {
    return new RunwayError(err.message || err.error || `HTTP ${res.status}`, err.code || "error", res.status);
  }
  if (typeof err === "string") {
    return new RunwayError(err, body.code || "error", res.status);
  }
  return new RunwayError(`HTTP ${res.status}`, "error", res.status);
}

/**
 * @param {{ baseUrl?: string, token?: string, fetch?: typeof fetch }} [options]
 */
export function createRunwayClient(options = {}) {
  const base = trimBase(options.baseUrl);
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("runway-kit requires fetch (Node >=18 or pass options.fetch)");
  }
  let token = options.token || null;
  let publicToken = null;
  let configPromise = null;

  async function resolveToken() {
    if (token) return token;
    if (publicToken) return publicToken;
    if (!configPromise) {
      configPromise = (async () => {
        const res = await fetchImpl(`${base}/_runway/config`, { method: "GET" });
        if (!res.ok) throw await readError(res);
        const body = await res.json();
        if (!body || typeof body.publicToken !== "string" || !body.publicToken) {
          throw new RunwayError("no publicToken in /_runway/config", "config_error", 500);
        }
        publicToken = body.publicToken;
        return publicToken;
      })().finally(() => {
        configPromise = null;
      });
    }
    return configPromise;
  }

  async function request(path, init = {}, { auth = true, allow404 = false } = {}) {
    const headers = new Headers(init.headers || {});
    if (auth) headers.set("Authorization", `Bearer ${await resolveToken()}`);
    const res = await fetchImpl(`${base}${path}`, { ...init, headers });
    if (res.status === 404 && allow404) return res;
    if (!res.ok) throw await readError(res);
    return res;
  }

  const kv = {
    /** @param {string} key */
    async get(key) {
      const res = await request(`/_runway/kv/${encodePath(key)}`, { method: "GET" }, { allow404: true });
      if (res.status === 404) return null;
      return res.text();
    },
    /**
     * @param {string} key
     * @param {string | Uint8Array | ArrayBuffer} value
     * @param {{ contentType?: string }} [opts]
     */
    async put(key, value, opts = {}) {
      const headers = { "content-type": opts.contentType || "text/plain; charset=utf-8" };
      const body = value instanceof Uint8Array || value instanceof ArrayBuffer ? value : String(value);
      await request(`/_runway/kv/${encodePath(key)}`, { method: "PUT", headers, body });
    },
    /** @param {string} key */
    async del(key) {
      await request(`/_runway/kv/${encodePath(key)}`, { method: "DELETE" });
    },
    /** @param {{ prefix?: string, cursor?: string }} [opts] */
    async list(opts = {}) {
      const params = new URLSearchParams();
      if (opts.prefix) params.set("prefix", opts.prefix);
      if (opts.cursor) params.set("cursor", opts.cursor);
      const qs = params.toString();
      const res = await request(`/_runway/kv${qs ? `?${qs}` : ""}`, { method: "GET" });
      return res.json();
    },
  };

  const blob = {
    /**
     * @param {Blob | Uint8Array | ArrayBuffer | string} input
     * @param {{ visibility?: "public" | "private", name?: string, contentType?: string }} [opts]
     */
    async upload(input, opts = {}) {
      const visibility = opts.visibility || "private";
      const params = new URLSearchParams({ visibility });
      if (opts.name) params.set("name", opts.name);
      const headers = {};
      if (opts.contentType) headers["content-type"] = opts.contentType;
      else if (input && typeof input === "object" && "type" in input && input.type) {
        headers["content-type"] = input.type;
      }
      const res = await request(`/_runway/blob?${params.toString()}`, {
        method: "PUT",
        headers,
        body: input,
      });
      return res.json();
    },
    /** @param {string} key */
    url(key) {
      return `${base}/_runway/blob/${encodePath(key)}`;
    },
    /** @param {string} key */
    async del(key) {
      await request(`/_runway/blob/${encodePath(key)}`, { method: "DELETE" });
    },
  };

  return {
    baseUrl: base,
    config: async () => {
      const res = await request("/_runway/config", { method: "GET" }, { auth: false });
      return res.json();
    },
    kv,
    blob,
  };
}

function encodePath(key) {
  return String(key)
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}
