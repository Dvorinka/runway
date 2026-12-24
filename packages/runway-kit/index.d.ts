export class RunwayError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number);
}

export interface RunwayClientOptions {
  /** Origin serving the deployment, e.g. "https://app.example.com". Defaults to same-origin (""). */
  baseUrl?: string;
  /** `rk_` secret or `rkp_` publishable token. Omitted: fetched from `/_runway/config` (`rkp_`). */
  token?: string;
  /** Custom fetch implementation (defaults to globalThis.fetch). */
  fetch?: typeof fetch;
}

export interface KvEntry {
  key: string;
  size: number;
  contentType: string;
  updatedAt: string;
}

export interface KvListResult {
  entries: KvEntry[];
  nextCursor: string | null;
}

export interface RunwayConfig {
  publicToken: string;
  services: { blob: boolean; kv: boolean };
}

export interface BlobUploadResult {
  key: string;
  url: string;
  size: number;
  contentType: string;
}

export interface RunwayClient {
  baseUrl: string;
  config(): Promise<RunwayConfig>;
  kv: {
    /** Raw text value, or null when the key is absent. */
    get(key: string): Promise<string | null>;
    put(
      key: string,
      value: string | Uint8Array | ArrayBuffer,
      opts?: { contentType?: string },
    ): Promise<void>;
    del(key: string): Promise<void>;
    list(opts?: { prefix?: string; cursor?: string }): Promise<KvListResult>;
  };
  blob: {
    upload(
      input: Blob | Uint8Array | ArrayBuffer | string,
      opts?: { visibility?: "public" | "private"; name?: string; contentType?: string },
    ): Promise<BlobUploadResult>;
    url(key: string): string;
    del(key: string): Promise<void>;
  };
}

export function createRunwayClient(options?: RunwayClientOptions): RunwayClient;
