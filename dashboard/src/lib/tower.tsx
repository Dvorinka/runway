import { api, type AppNotification, type Deployment, type Project } from "@/lib/api";
import { peek, setCache, useCached } from "@/lib/cache";
import { isRunning } from "@/components/ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export interface TowerData {
  projects: Project[] | null;
  deployments: Deployment[] | null;
  running: Deployment[];
  light: Map<string, Deployment>;
  unread: number;
  setUnread: (next: number) => void;
  refresh: () => void;
}

const TowerContext = createContext<TowerData | null>(null);

export function TowerProvider({ children }: { children: React.ReactNode }) {
  const { data: projRes, refresh: refreshProj } = useCached(
    "/api/v1/projects",
    () => api.projects(),
    { ttl: 15_000, interval: 45_000 },
  );
  const { data: notifRes, refresh: refreshNotif } = useCached(
    "/api/v1/notifications",
    () => api.notifications(),
    { ttl: 15_000, interval: 30_000 },
  );

  const [fast, setFast] = useState(false);
  const { data: depRes, refresh: refreshDeps } = useCached(
    "/api/v1/deployments?limit=500&hours=336",
    () => api.deploymentsIndex({ hours: 336, limit: 500 }),
    { ttl: 4_500, interval: fast ? 5_000 : 20_000 },
  );

  const running = useMemo(
    () => (depRes?.deployments ?? []).filter((d) => isRunning(d.status, d.conclusion)),
    [depRes],
  );

  useEffect(() => {
    setFast(running.length > 0);
  }, [running.length]);

  const setUnread = useCallback((next: number) => {
    const cur = peek<{ notifications: AppNotification[]; unread: number }>("/api/v1/notifications");
    setCache("/api/v1/notifications", {
      notifications: cur?.notifications ?? [],
      unread: Math.max(0, next),
    });
  }, []);

  const refresh = useCallback(() => {
    refreshProj(true);
    refreshDeps(true);
    refreshNotif(true);
  }, [refreshProj, refreshDeps, refreshNotif]);

  const value = useMemo<TowerData>(() => {
    const projects = projRes?.projects ?? null;
    const deployments = depRes?.deployments ?? null;
    const light = new Map<string, Deployment>();
    for (const d of running) if (!light.has(d.project_id)) light.set(d.project_id, d);
    for (const d of deployments ?? []) {
      if (!light.has(d.project_id) && d.environment_id === "prod") light.set(d.project_id, d);
    }
    for (const d of deployments ?? []) {
      if (!light.has(d.project_id)) light.set(d.project_id, d);
    }
    return {
      projects,
      deployments,
      running,
      light,
      unread: notifRes?.unread ?? 0,
      setUnread,
      refresh,
    };
  }, [projRes, depRes, running, notifRes, setUnread, refresh]);

  return <TowerContext.Provider value={value}>{children}</TowerContext.Provider>;
}

export function useTowerData(): TowerData {
  const ctx = useContext(TowerContext);
  if (!ctx) {
    throw new Error("useTowerData must be used inside TowerProvider");
  }
  return ctx;
}
