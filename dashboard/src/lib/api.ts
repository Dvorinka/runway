import { dedupe, fetchCached, getEtag, invalidate, peek, setEtag } from "./cache.ts";

export interface Project {
  id: string;
  team_id: string;
  name: string;
  slug: string | null;
  description: string | null;
  url: string | null;
  primary_url?: string | null;
  repo_provider: string;
  repo_full_name: string;
  repo_branch: string;
  remote_node_id: string | null;
  has_avatar?: boolean;
  config: Record<string, unknown>;
  environments?: { id: string; name: string; slug: string; branch?: string; status?: string }[];
  status: string;
  preset?: string | null;
  production_deployment_id?: string | null;
  latest_deployment?: Deployment | null;
  created_at: string;
}

export interface KeyDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface PromotionDiff {
  environment_id: string;
  from_deployment_id: string | null;
  to_deployment_id: string;
  already_current: boolean;
  promotable: boolean;
  alias: string;
  env: KeyDiff;
  config: KeyDiff;
  domains_unchanged: string[];
  redirects: KeyDiff;
}

export interface DeploymentPreview {
  embeddable: boolean;
  probed: boolean;
  iframe_url?: string;
  display_url: string;
  preset?: string | null;
  status?: number | null;
  content_type?: string | null;
  reason?: string | null;
  via_fallback?: boolean;
  og?: {
    title?: string;
    description?: string;
    og?: Record<string, string>;
    twitter?: Record<string, string>;
    favicon?: string;
  } | null;
}

export interface Deployment {
  id: string;
  project_id: string;
  project_name?: string;
  environment_id: string;
  branch: string;
  commit_sha: string;
  commit_meta?: { message?: string; author?: string; author_name?: string };
  repo_provider?: string;
  repo_full_name?: string;
  repo_base_url?: string;
  status: string;
  conclusion: string | null;
  computed_status?: string | null;
  container_id?: string | null;
  container_name?: string | null;
  container_status: string | null;
  public_inspect?: boolean;
  trigger?: string;
  error?: string | { message?: string; status?: string } | null;
  url?: string;
  preview_url?: string | null;
  urls?: { immutable?: string | null; environment?: string | null; branch?: string | null };
  env_state?: {
    subdomain: string;
    current_deployment_id: string | null;
    previous_deployment_id: string | null;
  } | null;
  prod_state?: {
    subdomain: string;
    current_deployment_id: string | null;
    previous_deployment_id: string | null;
  } | null;
  concluded_at?: string | null;
  created_at: string;
}

export interface Me {
  id: number;
  email: string;
  username: string;
  name: string | null;
  has_avatar: boolean;
  totp_enabled?: boolean;
  email_verified?: boolean;
}

export interface EnvVar {
  key: string;
  value: string;
  environment: string | null;
}

export interface CronJob {
  id: string;
  name: string;
  schedule: string;
  branch: string;
  environment_id: string | null;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  kind: string;
  http_path: string | null;
  http_method: string | null;
  last_status: string | null;
  last_error: string | null;
}

export interface RedirectRule {
  id: string;
  source_path: string;
  target_url: string;
  status_code: number;
  enabled: boolean;
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  has_secret: boolean;
  events: string[];
  status: string;
}

export interface Domain {
  id: string;
  hostname: string;
  type: string;
  status: string;
  environment_id?: string | null;
}

export interface GitConnection {
  id: number;
  base_url: string | null;
  username: string | null;
}

export interface Repo {
  id: number | string;
  full_name: string;
  name: string;
  default_branch: string;
}

export interface AllowlistRule {
  id: number;
  type: string;
  value: string;
}

export interface ApiKey {
  id: string;
  name: string;
  status: string;
  last_used_at: string | null;
  last_connected_at?: string | null;
  created_at: string;
  /** Set when the key only works on one project. */
  project_id: string | null;
  /** Empty = everything. */
  scopes: string[];
}

export interface RemoteNode {
  id: string;
  name: string;
  host: string;
  docker_url: string;
  status: string;
  max_deployments: number | null;
  tls: boolean;
  meta: Record<string, unknown> | null;
  updated_at: string;
}

export interface NodeToken {
  id: string;
  name: string;
  expires_at: string;
  revoked: boolean;
  expired: boolean;
}

export interface NodeTlsProvision {
  node: RemoteNode;
  ca_pem: string;
  server_cert_pem: string;
  server_key_pem: string;
  dockerd: Record<string, unknown>;
}

export interface Team {
  id: string;
  name: string;
  slug: string | null;
  role: string;
  has_avatar?: boolean;
}

export interface TeamMember {
  user_id: number;
  username: string;
  role: string;
}

export interface TeamDetail {
  id: string;
  name: string;
  slug: string | null;
  has_avatar?: boolean;
  members: TeamMember[];
}

export interface TeamInvite {
  id: string;
  email: string;
  role: string;
  status: string;
  expires_at: string;
}

export interface AuditEntry {
  id: number;
  action: string;
  username: string | null;
  user_id: number | null;
  team_id?: string | null;
  team_name?: string | null;
  project_id: string | null;
  project_name?: string | null;
  resource_type: string | null;
  resource_id: string | null;
  detail: string | null;
  created_at: string;
}

export interface Storage {
  id: string;
  name: string;
  type: string;
  status: string;
  engine: string;
  config: Record<string, unknown>;
  error: string | null;
  links: { project_id: string; project_name: string }[];
  created_at: string;
}

export interface ServiceUsage {
  keys?: number;
  bytes?: number;
  objects?: number;
}

export interface Service {
  kind: string;
  status: string;
  managed: boolean;
  usage: ServiceUsage;
  tokens: string[];
}

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
  team_id: string | null;
  project_id: string | null;
}

export interface TeamWebhook {
  id: string;
  team_id: string;
  name: string;
  url: string;
  has_secret: boolean;
  events: string[];
  project_ids: string[] | null;
  status: string;
}

export interface UsageProject extends Omit<Usage, "days" | "projects"> {
  project_id: string;
}

export interface Usage {
  days: number;
  deployments: number;
  succeeded: number;
  failed: number;
  build_seconds: number;
  artifact_bytes: number;
  image_bytes: number;
  bandwidth_bytes: number;
  projects?: UsageProject[];
}

export interface DeploymentManifest {
  id: string;
  project_id: string;
  environment_id: string;
  branch: string;
  commit_sha: string;
  preset: string | null;
  runtime: string;
  status: string;
  computed_status: string;
  conclusion: string | null;
  aliases: Record<string, string>;
  env_keys: string[];
  usage: { build_seconds: number; artifact_bytes: number; log_bytes: number };
  created_at: string;
  concluded_at: string | null;
}

export interface TeamKernStatus {
  configured: boolean;
  has_token: boolean;
  url?: string;
  project?: string;
  updated_at?: string;
}

export interface DependencyItem {
  id: string;
  name: string;
  layer: string;
  control: "owned" | "self_hosted_third_party" | "external_saas" | "external_registry";
  status: "active" | "dormant" | "overridden" | "unavailable";
  target: string;
  note: string;
  replacement: string;
}

export interface AdminSystem {
  available: boolean;
  reason?: string | null;
  images: { count: number; size: number };
  containers: { count: number; size: number };
  volumes: { count: number; size: number };
  build_cache: { count: number; size: number };
}

export interface PlatformDependencies {
  summary: {
    self_sufficiency_pct: number;
    owned_count: number;
    self_hosted_third_party_count: number;
    external_active_count: number;
    external_optional_off_count: number;
    postgres_ms: number;
    postgres_version: string;
    docker_ms: number | null;
    docker_version: string | null;
    traefik_up: boolean;
    runner_images_remaining: number;
    total_runners: number;
    overrides_active: number;
  };
  items: DependencyItem[];
}

export interface DeployHook {
  id: string;
  name: string;
  branch: string | null;
  created_at: string;
  /** Masked: the token is only shown once, at creation. */
  url: string;
}

export interface CreateProjectInput {
  name: string;
  provider?: string;
  repo_id?: number;
  repo_full_name: string;
  installation_id?: number;
  connection_id?: number;
  branch?: string;
  preset?: string;
}

export interface AffectedItem {
  kind: string;
  id: string;
  label: string;
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  affected?: AffectedItem[];
  constructor(status: number, message: string, code?: string, affected?: AffectedItem[]) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.affected = affected;
  }
}

function invalidateFor(path: string) {
  if (path.startsWith("/api/auth/")) invalidate("/api/auth/me");
  if (path.includes("/projects") || path.includes("/deployments")) {
    invalidate("/api/v1/projects");
    invalidate("/api/v1/deployments");
    invalidate("/api/v1/audit");
  }
  if (path.includes("/notifications")) invalidate("/api/v1/notifications");
  if (path.includes("/teams") || path.includes("/invites")) {
    invalidate("/api/v1/teams");
    invalidate("/api/v1/projects");
    invalidate("/api/v1/audit");
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const run = async (conditional = true): Promise<T> => {
    const headers: Record<string, string> = {};
    const hasBody = init?.body !== undefined && init?.body !== null;
    if (hasBody || method !== "GET") headers["content-type"] = "application/json";
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        headers[k] = v;
      });
    }
    if (method === "GET" && conditional) {
      const cachedTag = getEtag(path);
      if (cachedTag && peek(path) !== undefined) {
        headers["if-none-match"] = cachedTag;
      }
    }
    const res = await fetch(path, {
      credentials: "include",
      ...init,
      headers,
    });
    if (res.status === 304 && method === "GET") {
      const existing = peek<T>(path);
      if (existing !== undefined) return existing;
      // A 304 without a cached representation is unusable: retry once
      // unconditionally so the caller gets a fresh body.
      if (conditional) return run(false);
    }
    if (!res.ok) {
      if (res.status === 401 && method === "GET") invalidate();
      const body = await res.json().catch(() => ({}));
      const err = body as {
        error?: string;
        code?: string;
        affected?: AffectedItem[];
      };
      throw new ApiRequestError(
        res.status,
        err.error || `${res.status}`,
        err.code,
        err.affected,
      );
    }
    if (res.status === 204) {
      if (method !== "GET") invalidateFor(path);
      return undefined as T;
    }
    const data = (await res.json()) as T;
    if (method === "GET") {
      const etag = res.headers.get("etag");
      if (etag) setEtag(path, etag);
    }
    if (method !== "GET") invalidateFor(path);
    return data;
  };
  if (method === "GET") return dedupe(`get:${path}`, () => run());
  return run();
}

let bootMe: Promise<Me | null> | null = null;

/** Start fetching /api/auth/me before React finishes mounting. */
export function prefetchMe(): Promise<Me | null> {
  if (!bootMe) {
    bootMe = fetchCached("/api/auth/me", () => api.me(), { ttl: 30_000 }).catch(() => null);
  }
  return bootMe;
}

export function consumeBootMe(): Promise<Me | null> {
  if (bootMe) {
    const p = bootMe;
    bootMe = null;
    return p;
  }
  return fetchCached("/api/auth/me", () => api.me(), { ttl: 30_000 }).catch(() => null);
}

export const api = {
  me: () => req<Me>("/api/auth/me"),
  health: () => req<{ status: string; version?: string }>("/health"),
  login: (email: string, password: string) =>
    req<{ ok?: boolean; two_factor?: boolean; pending?: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  totpChallenge: (pending: string, code: string) =>
    req<{ ok: boolean }>("/api/auth/totp/challenge", {
      method: "POST",
      body: JSON.stringify({ pending, code }),
    }),
  totpEnroll: () =>
    req<{ secret: string; otpauth_url: string }>("/api/auth/totp/enroll", {
      method: "POST",
    }),
  totpVerify: (code: string) =>
    req<{ ok: boolean; recovery_codes: string[] }>("/api/auth/totp/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  totpDisable: (password: string) =>
    req<{ ok: boolean }>("/api/auth/totp/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  register: (email: string, password: string, username?: string) =>
    req<{ ok: boolean }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, username }),
    }),
  logout: () => req<void>("/api/auth/logout", { method: "POST" }),
  providers: () =>
    req<{ magic_link: boolean; github: boolean; google: boolean }>(
      "/api/auth/providers",
    ),
  magicLink: (email: string) =>
    req<{ ok: boolean }>("/api/auth/email/login", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  emailResend: () =>
    req<{ ok: boolean; verified?: boolean }>("/api/auth/email/resend", {
      method: "POST",
    }),
  oidcInfo: () =>
    req<{ enabled: boolean; display_name: string | null }>("/api/auth/oidc/info"),
  githubAppStatus: () =>
    req<{
      configured: boolean;
      source: "env" | "db";
      slug: string | null;
      install_url: string | null;
      web_base: string;
    }>("/api/v1/github/app/status"),
  githubAppRegister: () =>
    req<{ url: string; manifest: Record<string, unknown>; state: string }>(
      "/api/v1/github/app/register",
    ),

  projects: () => req<{ projects: Project[] }>("/api/v1/projects"),
  project: (id: string) => req<Project>(`/api/v1/projects/${id}`),
  createProject: (body: CreateProjectInput) =>
    req<Project>("/api/v1/projects", { method: "POST", body: JSON.stringify(body) }),
  deleteProject: (id: string, confirm: string, confirmed = false) =>
    req<void>(`/api/v1/projects/${id}${confirmed ? "?confirm=true" : ""}`, {
      method: "DELETE",
      body: JSON.stringify({ confirm }),
    }),
  patchProject: (id: string, body: Record<string, unknown>) =>
    req<Project>(`/api/v1/projects/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  bypassSecret: (id: string) =>
    req<{ secret: string }>(`/api/v1/projects/${id}/protection/bypass-secret`),
  rotateBypassSecret: (id: string) =>
    req<{ secret: string }>(`/api/v1/projects/${id}/protection/bypass-secret/rotate`, {
      method: "POST",
    }),
  exportProject: (id: string) => req<Record<string, unknown>>(`/api/v1/projects/${id}/export`),
  importProject: (id: string, body: unknown) =>
    req<{ ok: boolean }>(`/api/v1/projects/${id}/import`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  speedInsights: (id: string, days = 7) =>
    req<{
      days: number;
      views: number;
      p75: { lcp?: number; fcp?: number; inp?: number; cls?: number; ttfb?: number };
      paths: { path: string; views: number; lcp?: number }[];
      series: { day: string; views: number; lcp?: number }[];
    }>(`/api/v1/projects/${id}/speed?days=${days}`),

  webAnalytics: (id: string, days = 7) =>
    req<{
      days: number;
      views: number;
      visitors: number;
      series: { day: string; views: number; visitors: number }[];
      pages: { path: string; views: number; visitors: number }[];
      referrers: { host: string; views: number }[];
      events: { name: string; count: number }[];
    }>(`/api/v1/projects/${id}/analytics?days=${days}`),

  statusPage: (slug: string) => req(`/api/v1/status/${slug}`),

  getEnv: (id: string) => req<{ env: EnvVar[] }>(`/api/v1/projects/${id}/env`),
  patchEnv: (id: string, vars: { key: string; value?: string; delete?: boolean; environment?: string }[]) =>
    req<{ ok: boolean }>(`/api/v1/projects/${id}/env`, {
      method: "PATCH",
      body: JSON.stringify(vars),
    }),

  deployments: (projectId: string) =>
    req<{ deployments: Deployment[] }>(`/api/v1/projects/${projectId}/deployments`),
  deploymentsIndex: (q?: { limit?: number; hours?: number }) => {
    const p = new URLSearchParams();
    if (q?.limit) p.set("limit", String(q.limit));
    if (q?.hours) p.set("hours", String(q.hours));
    const s = p.toString();
    return req<{ deployments: Deployment[] }>(`/api/v1/deployments${s ? `?${s}` : ""}`);
  },
  projectUsage: (id: string, days = 30) =>
    req<Usage>(`/api/v1/projects/${id}/usage?days=${days}`),
  teamUsage: (id: string, days = 30) => req<Usage>(`/api/v1/teams/${id}/usage?days=${days}`),
  deployHooks: (projectId: string) =>
    req<{ hooks: DeployHook[] }>(`/api/v1/projects/${projectId}/hooks`),
  createDeployHook: (projectId: string, body: { name?: string; branch?: string }) =>
    req<{ hook: { id: string; name: string; branch: string | null }; url: string }>(
      `/api/v1/projects/${projectId}/hooks`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  deleteDeployHook: (projectId: string, hookId: string) =>
    req<void>(`/api/v1/projects/${projectId}/hooks/${hookId}`, { method: "DELETE" }),
  deploy: (projectId: string, body: { branch?: string } = {}) =>
    req<Deployment>(`/api/v1/projects/${projectId}/deployments`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deployment: (id: string) => req<Deployment>(`/api/v1/deployments/${id}`),
  patchDeployment: (id: string, body: { public_inspect: boolean }) =>
    req<Deployment>(`/api/v1/deployments/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deploymentManifest: (id: string) =>
    req<DeploymentManifest>(`/api/v1/deployments/${id}/manifest`),
  deploymentSourceUrl: (id: string) => `/api/v1/deployments/${id}/source`,
  updateMe: (body: { name?: string; username?: string; email?: string }) =>
    req<Me>("/api/auth/me", { method: "PATCH", body: JSON.stringify(body) }),
  changePassword: (current_password: string, new_password: string) =>
    req<{ ok: boolean }>("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),
  deleteMe: (password: string) =>
    req<void>("/api/auth/me", { method: "DELETE", body: JSON.stringify({ password }) }),
  apiKeys: () => req<{ keys: ApiKey[] }>("/api/v1/keys"),
  createApiKey: (name: string, project_id?: string, scopes: string[] = []) =>
    req<{ id: string; token: string; scopes?: string[] }>("/api/v1/keys", {
      method: "POST",
      body: JSON.stringify({ name, project_id, scopes }),
    }),
  revokeApiKey: (id: string) =>
    req<void>(`/api/v1/keys/${id}`, { method: "DELETE" }),
  deploymentStats: (id: string) =>
    req<{
      running: boolean;
      container_name?: string | null;
      cpu_pct?: number;
      mem_used?: number;
      mem_limit?: number;
      net_rx?: number;
      net_tx?: number;
      pids?: number;
    }>(`/api/v1/deployments/${id}/stats`),
  deploymentOg: (id: string, path = "/") =>
    req<{
      ok: boolean;
      url: string;
      reason?: string;
      report?: {
        title?: string;
        description?: string;
        og: Record<string, string>;
        twitter: Record<string, string>;
        favicon?: string;
      };
    }>(`/api/v1/deployments/${id}/og?path=${encodeURIComponent(path)}`),
  deploymentPreview: (id: string, preferPrimary = false) =>
    req<DeploymentPreview>(
      `/api/v1/deployments/${id}/preview${preferPrimary ? "?prefer=primary" : ""}`,
    ),
  deploymentFiles: (id: string) =>
    req<{ ok: boolean; files?: { path: string; size: number }[]; reason?: string }>(
      `/api/v1/deployments/${id}/files`,
    ),
  deploymentMetrics: (id: string) =>
    req<{
      container_name?: string | null;
      samples: {
        ts: string;
        cpu_pct: number;
        mem_used: number;
        net_rx: number;
        net_tx: number;
        pids: number;
      }[];
    }>(`/api/v1/deployments/${id}/metrics`),
  projectLogs: (projectId: string, tail = 300) =>
    fetch(`/api/v1/projects/${projectId}/logs?tail=${tail}`, {
      credentials: "include",
    }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`logs ${r.status}`)))),
  deploymentLogs: (id: string, tail = 500) =>
    fetch(`/api/v1/deployments/${id}/logs?tail=${tail}`, {
      credentials: "include",
    }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`logs ${r.status}`)))),
  redeploy: (id: string) =>
    req<Deployment>(`/api/v1/deployments/${id}/redeploy`, { method: "POST" }),
  rollback: (projectId: string, envId: string) =>
    req<{ subdomain: string; deployment_id: string; previous_deployment_id: string | null }>(
      `/api/v1/projects/${projectId}/environments/${envId}/rollback`,
      { method: "POST" },
    ),
  promote: (id: string, environmentId = "prod") =>
    req<{
      subdomain: string;
      environment_id: string;
      deployment_id: string;
      previous_deployment_id: string | null;
    }>(`/api/v1/deployments/${id}/promote`, {
      method: "POST",
      body: JSON.stringify({ environment_id: environmentId }),
    }),
  promotionDiff: (id: string, environmentId = "prod") =>
    req<PromotionDiff>(
      `/api/v1/deployments/${id}/diff?environment_id=${encodeURIComponent(environmentId)}`,
    ),
  skip: (id: string) =>
    req<{ ok: boolean }>(`/api/v1/deployments/${id}/skip`, { method: "POST" }),
  uploadDeploy: (projectId: string, body: Blob) =>
    fetch(`/api/v1/projects/${projectId}/deployments/upload`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/gzip" },
      body,
    }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? `upload failed (${r.status})`);
      invalidateFor(`/api/v1/projects/${projectId}/deployments`);
      return d as Deployment;
    }),
  cancel: (id: string) =>
    req<Deployment>(`/api/v1/deployments/${id}/cancel`, { method: "POST" }),
  reconcile: (id: string) =>
    req<Deployment>(`/api/v1/deployments/${id}/reconcile`, { method: "POST" }),
  setAvatar: (file: Blob) =>
    fetch(`/api/auth/avatar`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": file.type },
      body: file,
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "upload failed");
      invalidate("/api/auth/me");
    }),
  deleteAvatar: () =>
    req<void>(`/api/auth/avatar`, { method: "DELETE" }),
  setEntityAvatar: (kind: "team" | "project", id: string, file: Blob) =>
    fetch(`/api/v1/${kind === "team" ? "teams" : "projects"}/${id}/avatar`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": file.type },
      body: file,
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "upload failed");
      invalidate(kind === "team" ? "/api/v1/teams" : "/api/v1/projects");
    }),
  deleteEntityAvatar: (kind: "team" | "project", id: string) =>
    req<void>(`/api/v1/${kind === "team" ? "teams" : "projects"}/${id}/avatar`, {
      method: "DELETE",
    }),

  cron: (projectId: string) =>
    req<{ cron_jobs: CronJob[] }>(`/api/v1/projects/${projectId}/cron`),
  createCron: (projectId: string, body: { name: string; schedule: string; branch?: string; environment_id?: string; kind?: string; http_path?: string; http_method?: string }) =>
    req<CronJob & { secret?: string }>(`/api/v1/projects/${projectId}/cron`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchCron: (projectId: string, jobId: string, enabled: boolean) =>
    req<CronJob>(`/api/v1/projects/${projectId}/cron/${jobId}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  deleteCron: (projectId: string, jobId: string) =>
    req<void>(`/api/v1/projects/${projectId}/cron/${jobId}`, { method: "DELETE" }),

  redirects: (projectId: string) =>
    req<{ redirect_rules: RedirectRule[] }>(`/api/v1/projects/${projectId}/redirects`),
  createRedirect: (
    projectId: string,
    body: { source_path: string; target_url: string; status_code?: number },
  ) =>
    req<RedirectRule>(`/api/v1/projects/${projectId}/redirects`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchRedirect: (projectId: string, rid: string, body: Partial<RedirectRule>) =>
    req<RedirectRule>(`/api/v1/projects/${projectId}/redirects/${rid}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteRedirect: (projectId: string, rid: string) =>
    req<void>(`/api/v1/projects/${projectId}/redirects/${rid}`, { method: "DELETE" }),

  webhooks: (projectId: string) =>
    req<{ webhooks: Webhook[] }>(`/api/v1/projects/${projectId}/webhooks`),
  createWebhook: (
    projectId: string,
    body: { name: string; url: string; secret?: string; events?: string[] },
  ) =>
    req<Webhook>(`/api/v1/projects/${projectId}/webhooks`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteWebhook: (projectId: string, webhookId: string) =>
    req<void>(`/api/v1/projects/${projectId}/webhooks/${webhookId}`, { method: "DELETE" }),

  domains: (projectId: string) =>
    req<{ domains: Domain[] }>(`/api/v1/projects/${projectId}/domains`),
  addDomain: (projectId: string, hostname: string) =>
    req<Domain>(`/api/v1/projects/${projectId}/domains`, {
      method: "POST",
      body: JSON.stringify({ hostname, type: "route" }),
    }),
  deleteDomain: (projectId: string, domainId: string, confirmed = false) =>
    req<void>(
      `/api/v1/projects/${projectId}/domains/${domainId}${confirmed ? "?confirm=true" : ""}`,
      { method: "DELETE" },
    ),
  verifyDomain: (projectId: string, domainId: string) =>
    req<{ ok: boolean; status?: string }>(
      `/api/v1/projects/${projectId}/domains/${domainId}/verify`,
      { method: "POST", body: "{}" },
    ),
  assignCloudflareDomain: (projectId: string, domainId: string) =>
    req<{ ok: boolean }>(
      `/api/v1/projects/${projectId}/domains/${domainId}/assign-cloudflare`,
      { method: "POST", body: "{}" },
    ),

  cfStatus: (teamId: string) =>
    req<{
      connected: boolean;
      account_name?: string;
      auth_method?: string;
      tunnel_name?: string;
      container_status?: string;
    }>(`/api/v1/teams/${teamId}/cloudflare`),
  cfConnect: (teamId: string, apiToken: string) =>
    req<void>(`/api/v1/teams/${teamId}/cloudflare/connect`, {
      method: "POST",
      body: JSON.stringify({ api_token: apiToken }),
    }),
  cfDisconnect: (teamId: string) =>
    req<void>(`/api/v1/teams/${teamId}/cloudflare`, { method: "DELETE" }),

  gitConnect: (provider: string, body: { base_url?: string; workspace?: string; token: string }) =>
    req<GitConnection>(`/api/v1/git/${provider}/connect`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  gitConnections: (provider: string) =>
    req<{ connections: GitConnection[] }>(`/api/v1/git/${provider}/connections`),
  gitRepos: (provider: string, connId: number) =>
    req<{ repositories: Repo[] }>(`/api/v1/git/${provider}/connections/${connId}/repos`),

  allowlist: () => req<{ rules: AllowlistRule[] }>("/api/v1/admin/allowlist"),
  addAllowlistRule: (type: string, value: string) =>
    req<AllowlistRule>("/api/v1/admin/allowlist", {
      method: "POST",
      body: JSON.stringify({ type, value }),
    }),
  deleteAllowlistRule: (id: number) =>
    req<void>(`/api/v1/admin/allowlist/${id}`, { method: "DELETE" }),

  adminJobs: (status?: string, limit = 25) =>
    req<{
      counts: { status: string; count: number }[];
      jobs: {
        id: number;
        kind: string;
        status: string;
        attempts: number;
        last_error: string | null;
        created_at: string;
        updated_at: string;
      }[];
    }>(`/api/v1/admin/jobs${status ? `?status=${status}&` : "?"}limit=${limit}`),
  retryJob: (id: number) =>
    req<{ ok: boolean }>(`/api/v1/admin/jobs/${id}/retry`, { method: "POST" }),
  pruneJobs: (status: string) =>
    req<{ ok: boolean; deleted: number }>(`/api/v1/admin/jobs?status=${status}`, {
      method: "DELETE",
    }),

  adminSystem: () => req<AdminSystem>("/api/v1/admin/system"),
  adminDependencies: () => req<PlatformDependencies>("/api/v1/admin/dependencies"),

  nodes: () => req<{ nodes: RemoteNode[] }>("/api/v1/admin/nodes"),
  createNode: (body: { name: string; host: string; docker_url: string }) =>
    req<RemoteNode>("/api/v1/admin/nodes", { method: "POST", body: JSON.stringify(body) }),
  deleteNode: (id: string) => req<void>(`/api/v1/admin/nodes/${id}`, { method: "DELETE" }),
  checkNode: (id: string) =>
    req<RemoteNode>(`/api/v1/admin/nodes/${id}/health`, { method: "POST" }),
  provisionNodeTls: (id: string) =>
    req<NodeTlsProvision>(`/api/v1/admin/nodes/${id}/tls`, { method: "POST" }),
  clearNodeTls: (id: string) =>
    req<void>(`/api/v1/admin/nodes/${id}/tls`, { method: "DELETE" }),
  createNodeToken: (body: { name?: string; expires_hours?: number }) =>
    req<{ id: string; token: string; expires_hours: number }>("/api/v1/admin/nodes/tokens", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listNodeTokens: () => req<{ tokens: NodeToken[] }>("/api/v1/admin/nodes/tokens"),
  revokeNodeToken: (id: string) =>
    req<void>(`/api/v1/admin/nodes/tokens/${id}`, { method: "DELETE" }),
  approveNode: (id: string) =>
    req<RemoteNode>(`/api/v1/admin/nodes/${id}/approve`, { method: "POST" }),

  teams: () => req<{ teams: Team[] }>("/api/v1/teams"),
  createTeam: (name: string) =>
    req<{ team: Team }>("/api/v1/teams", { method: "POST", body: JSON.stringify({ name }) }),
  team: (id: string) => req<{ team: TeamDetail }>(`/api/v1/teams/${id}`),
  renameTeam: (id: string, name: string) =>
    req<{ ok: boolean }>(`/api/v1/teams/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  deleteTeam: (id: string) => req<void>(`/api/v1/teams/${id}`, { method: "DELETE" }),
  updateMember: (teamId: string, userId: number, role: string) =>
    req<{ ok: boolean }>(`/api/v1/teams/${teamId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  removeMember: (teamId: string, userId: number) =>
    req<void>(`/api/v1/teams/${teamId}/members/${userId}`, { method: "DELETE" }),
  invites: (teamId: string) =>
    req<{ invites: TeamInvite[] }>(`/api/v1/teams/${teamId}/invites`),
  createInvite: (teamId: string, email: string, role = "member") =>
    req<{ invite: TeamInvite }>(`/api/v1/teams/${teamId}/invites`, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  revokeInvite: (teamId: string, inviteId: string) =>
    req<{ ok: boolean }>(`/api/v1/teams/${teamId}/invites/${inviteId}`, { method: "DELETE" }),
  acceptInvite: (inviteId: string) =>
    req<{ ok: boolean; team_id: string }>(`/api/v1/invites/${inviteId}/accept`, {
      method: "POST",
    }),
  teamAudit: (teamId: string) =>
    req<{ entries: AuditEntry[] }>(`/api/v1/teams/${teamId}/audit`),
  audit: (q?: {
    team_id?: string;
    action?: string;
    limit?: number;
    before_id?: number;
    before_at?: string;
  }) => {
    const p = new URLSearchParams();
    if (q?.team_id) p.set("team_id", q.team_id);
    if (q?.action) p.set("action", q.action);
    if (q?.limit) p.set("limit", String(q.limit));
    if (q?.before_id) p.set("before_id", String(q.before_id));
    if (q?.before_at) p.set("before_at", q.before_at);
    const s = p.toString();
    return req<{ entries: AuditEntry[]; has_more: boolean }>(`/api/v1/audit${s ? `?${s}` : ""}`);
  },
  auditExport: async (q?: { team_id?: string; action?: string; limit?: number }) => {
    const p = new URLSearchParams();
    if (q?.team_id) p.set("team_id", q.team_id);
    if (q?.action) p.set("action", q.action);
    if (q?.limit) p.set("limit", String(q.limit));
    const s = p.toString();
    const res = await fetch(`/api/v1/audit/export${s ? `?${s}` : ""}`, {
      credentials: "include",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error || `${res.status}`);
    }
    return res.text();
  },
  teamWebhooks: (teamId: string) =>
    req<{ webhooks: TeamWebhook[] }>(`/api/v1/teams/${teamId}/webhooks`),
  createTeamWebhook: (
    teamId: string,
    body: { name: string; url: string; secret?: string; events?: string[] },
  ) =>
    req<TeamWebhook>(`/api/v1/teams/${teamId}/webhooks`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteTeamWebhook: (teamId: string, webhookId: string) =>
    req<void>(`/api/v1/teams/${teamId}/webhooks/${webhookId}`, { method: "DELETE" }),

  teamKern: (teamId: string) => req<TeamKernStatus>(`/api/v1/teams/${teamId}/kern`),
  putTeamKern: (teamId: string, body: { url: string; token: string; project: string }) =>
    req<TeamKernStatus>(`/api/v1/teams/${teamId}/kern`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteTeamKern: (teamId: string) =>
    req<void>(`/api/v1/teams/${teamId}/kern`, { method: "DELETE" }),

  storage: (teamId: string) =>
    req<{ storage: Storage[] }>(`/api/v1/teams/${teamId}/storage`),
  createStorage: (teamId: string, body: { name: string; type: string; engine?: string }) =>
    req<void>(`/api/v1/teams/${teamId}/storage`, { method: "POST", body: JSON.stringify(body) }),
  deleteStorage: (teamId: string, storageId: string, confirmed = false) =>
    req<void>(
      `/api/v1/teams/${teamId}/storage/${storageId}${confirmed ? "?confirm=true" : ""}`,
      { method: "DELETE" },
    ),
  resetStorage: (teamId: string, storageId: string) =>
    req<{ ok: boolean }>(`/api/v1/teams/${teamId}/storage/${storageId}/reset`, {
      method: "POST",
    }),
  linkStorage: (teamId: string, storageId: string, projectId: string) =>
    req<{ ok: boolean }>(`/api/v1/teams/${teamId}/storage/${storageId}/link`, {
      method: "POST",
      body: JSON.stringify({ project_id: projectId }),
    }),
  unlinkStorage: (teamId: string, storageId: string, projectId: string) =>
    req<void>(`/api/v1/teams/${teamId}/storage/${storageId}/link/${projectId}`, {
      method: "DELETE",
    }),

  services: (id: string) =>
    req<{ services: Service[] }>(`/api/v1/projects/${id}/services`),
  enableService: (id: string, kind: string) =>
    req<{ ok: boolean; kind: string }>(`/api/v1/projects/${id}/services/${kind}`, {
      method: "POST",
    }),
  disableService: (id: string, kind: string, purge = false) =>
    req<void>(`/api/v1/projects/${id}/services/${kind}${purge ? "?purge=true" : ""}`, {
      method: "DELETE",
    }),
  rotateService: (id: string, kind: string) =>
    req<{ ok: boolean; secret: string }>(
      `/api/v1/projects/${id}/services/${kind}/rotate`,
      { method: "POST" },
    ),
  blobObjects: (id: string, prefix?: string, limit = 100) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (prefix) p.set("prefix", prefix);
    return req<{ objects: { id: string; key: string; name: string | null; content_type: string; size: number; created_at: string }[]; count: number }>(
      `/api/v1/projects/${id}/services/blob/objects?${p}`,
    );
  },
  deleteBlobObject: (id: string, objectId: string) =>
    req<void>(`/api/v1/projects/${id}/services/blob/objects/${objectId}`, {
      method: "DELETE",
    }),
  kvEntries: (id: string, prefix?: string, limit = 100) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (prefix) p.set("prefix", prefix);
    return req<{ entries: { key: string; size: number; contentType: string; updatedAt: string }[]; count: number }>(
      `/api/v1/projects/${id}/services/kv/entries?${p}`,
    );
  },

  notifications: () =>
    req<{ notifications: AppNotification[]; unread: number }>("/api/v1/notifications"),
  markAllRead: () =>
    req<{ ok: boolean }>("/api/v1/notifications/mark-read", { method: "POST" }),
  markRead: (id: number) =>
    req<{ ok: boolean }>("/api/v1/notifications/mark-read", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),
  invitePreview: (id: string) =>
    req<{
      team_name: string;
      email: string;
      role: string;
      inviter: string | null;
      expires_at: string;
      expired: boolean;
      yours: boolean;
    }>(`/api/v1/invites/${id}`),
};

export function deploymentLogsStream(id: string): EventSource {
  return new EventSource(`/api/v1/deployments/${id}/logs/stream`);
}

export function projectEventsStream(projectId: string): EventSource {
  return new EventSource(`/api/v1/projects/${projectId}/events`);
}

export function towerEventsStream(): EventSource {
  return new EventSource("/api/v1/events/tower");
}
