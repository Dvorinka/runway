import { api } from "@/lib/api";
import { fetchCached } from "@/lib/cache";

const TAB_LOADERS: Record<string, () => Promise<unknown>> = {
  deployments: () => import("@/pages/project/deployments"),
  logs: () => import("@/pages/project/logs"),
  analytics: () => import("@/pages/project/analytics"),
  speed: () => import("@/pages/project/speed"),
  domains: () => import("@/pages/project/domains"),
  environment: () => import("@/pages/project/environment"),
  redirects: () => import("@/pages/project/redirects"),
  cron: () => import("@/pages/project/cron"),
  webhooks: () => import("@/pages/project/webhooks"),
  settings: () => import("@/pages/project/settings"),
};

export function prefetchProjectTab(tab: string): void {
  TAB_LOADERS[tab]?.().catch(() => {});
}

export function prefetchRoute(to: string): void {
  const [rawPath, rawSearch] = to.split("?");
  const path = rawPath || "/";

  if (path === "/") {
    void fetchCached("/api/v1/projects", () => api.projects(), { ttl: 15_000 }).catch(() => {});
    void fetchCached("/api/v1/deployments?limit=500&hours=336", () => api.deploymentsIndex({ hours: 336, limit: 500 }), { ttl: 10_000 }).catch(() => {});
    return;
  }
  if (path === "/projects") {
    void import("@/pages/Projects").catch(() => {});
    void fetchCached("/api/v1/projects", () => api.projects(), { ttl: 15_000 }).catch(() => {});
    return;
  }
  if (path === "/deployments") {
    void import("@/pages/Deployments").catch(() => {});
    void fetchCached("/api/v1/deployments?limit=200", () => api.deploymentsIndex({ limit: 200 }), { ttl: 10_000 }).catch(() => {});
    return;
  }
  if (path === "/activity") {
    void import("@/pages/Activity").catch(() => {});
    void fetchCached("/api/v1/audit?limit=50", () => api.audit({ limit: 50 }), { ttl: 15_000 }).catch(() => {});
    return;
  }
  if (path === "/usage") {
    void import("@/pages/Usage").catch(() => {});
    void fetchCached("/api/v1/teams", () => api.teams(), { ttl: 15_000 }).catch(() => {});
    void fetchCached("/api/v1/projects", () => api.projects(), { ttl: 15_000 }).catch(() => {});
    return;
  }
  if (path === "/teams") {
    void import("@/pages/Teams").catch(() => {});
    void fetchCached("/api/v1/teams", () => api.teams(), { ttl: 15_000 }).catch(() => {});
    return;
  }
  if (path === "/notifications") {
    void import("@/pages/Notifications").catch(() => {});
    void fetchCached("/api/v1/notifications", () => api.notifications(), { ttl: 10_000 }).catch(() => {});
    return;
  }
  if (path === "/settings") {
    void import("@/pages/Settings").catch(() => {});
    return;
  }
  if (path === "/docs" || path.startsWith("/docs/")) {
    void import("@/pages/Docs").catch(() => {});
    return;
  }

  const teamMatch = path.match(/^\/teams\/([^/]+)$/);
  if (teamMatch) {
    const id = teamMatch[1];
    void import("@/pages/Team").catch(() => {});
    void fetchCached(`/api/v1/teams/${id}`, () => api.team(id), { ttl: 15_000 }).catch(() => {});
    return;
  }

  const projMatch = path.match(/^\/projects\/([^/]+)$/);
  if (projMatch) {
    const id = projMatch[1];
    const tab = new URLSearchParams(rawSearch ?? "").get("tab") ?? "overview";
    void import("@/pages/Project").catch(() => {});
    prefetchProjectTab(tab);
    void fetchCached(`/api/v1/projects/${id}`, () => api.project(id), { ttl: 15_000 }).catch(() => {});
    void fetchCached(`/api/v1/projects/${id}/deployments`, () => api.deployments(id), { ttl: 10_000 }).catch(() => {});
    if (tab === "environment") void fetchCached(`/api/v1/projects/${id}/env`, () => api.getEnv(id), { ttl: 15_000 }).catch(() => {});
    if (tab === "domains") void fetchCached(`/api/v1/projects/${id}/domains`, () => api.domains(id), { ttl: 15_000 }).catch(() => {});
    return;
  }

  const depMatch = path.match(/^\/deployments\/([^/]+)$/);
  if (depMatch) {
    const id = depMatch[1];
    void import("@/pages/Deployment").catch(() => {});
    void fetchCached(`/api/v1/deployments/${id}`, () => api.deployment(id), { ttl: 8_000 }).catch(() => {});
  }
}
