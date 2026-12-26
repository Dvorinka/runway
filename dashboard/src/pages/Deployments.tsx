import { api } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { useTowerData } from "@/lib/tower";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { TrafficStrip } from "@/components/viz/TrafficStrip";
import { ComboBox, EmptyState, Input, Page, PageHeader, Segmented, Skeleton, isFailed, isRunning } from "@/components/ui";
import { envName, groupByDay } from "@/lib/utils";
import { Rocket, Search } from "@/components/icons";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const FILTERS = ["all", "running", "succeeded", "failed"] as const;
type Filter = (typeof FILTERS)[number];

export default function Deployments() {
  const { deployments: towerDeps } = useTowerData();
  const { data: depRes, error: fetchErr } = useCached(
    "/api/v1/deployments?limit=200",
    () => api.deploymentsIndex({ limit: 200 }),
    { ttl: 8_000, interval: 10_000 },
  );
  const deployments = depRes?.deployments ?? towerDeps;
  const error = fetchErr ? fetchErr.message : "";
  const [query, setQuery] = useState("");
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const filter: Filter = raw === "running" || raw === "succeeded" || raw === "failed" ? raw : "all";
  const env = params.get("env") ?? "";
  const proj = params.get("project") ?? "";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const [view, setView] = useState<"list" | "timeline">("list");

  const envChoices = useMemo(() => [...new Set(deployments?.map((d) => d.environment_id) ?? [])].sort(), [deployments]);
  const projChoices = useMemo(
    () => [...new Set(deployments?.map((d) => d.project_name).filter(Boolean) as string[])].sort(),
    [deployments],
  );
  const counts = useMemo(() => {
    const d = deployments ?? [];
    return {
      running: d.filter((x) => isRunning(x.status, x.conclusion)).length,
      failed: d.filter(isFailed).length,
    };
  }, [deployments]);

  const filtered = useMemo(
    () =>
      deployments?.filter((d) => {
        if (filter === "running" && !isRunning(d.status, d.conclusion)) return false;
        if (filter === "succeeded" && d.conclusion !== "succeeded") return false;
        if (filter === "failed" && !isFailed(d)) return false;
        if (env && d.environment_id !== env) return false;
        if (proj && d.project_name !== proj) return false;
        const q = query.toLowerCase();
        return (
          !q ||
          (d.project_name ?? "").toLowerCase().includes(q) ||
          (d.commit_meta?.message ?? "").toLowerCase().includes(q) ||
          d.commit_sha.toLowerCase().includes(q) ||
          d.branch.toLowerCase().includes(q)
        );
      }),
    [deployments, query, filter, env, proj],
  );
  const groups = useMemo(() => groupByDay(filtered ?? []), [filtered]);

  return (
    <Page>
      <PageHeader
        title="Deployments"
        actions={
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "list", label: "List" },
              { value: "timeline", label: "Timeline" },
            ]}
          />
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Commit, branch or project"
            aria-label="Search deployments"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        {projChoices.length > 1 && (
          <ComboBox
            value={proj}
            onChange={(v) => setParam("project", v)}
            options={[{ value: "", label: "All projects" }, ...projChoices.map((p) => ({ value: p, label: p }))]}
            searchPlaceholder="Filter projects"
            className="w-full sm:w-44"
          />
        )}
        {envChoices.length > 1 && (
          <ComboBox
            value={env}
            onChange={(v) => setParam("env", v)}
            options={[
              { value: "", label: "All environments" },
              ...envChoices.map((e) => ({ value: e, label: envName(e) })),
            ]}
            searchPlaceholder="Filter environments"
            className="w-full sm:w-44"
          />
        )}
        <Segmented
          label="Filter by status"
          value={filter}
          onChange={(f) => setParam("status", f === "all" ? "" : f)}
          className="sm:ml-auto"
          options={[
            { value: "all", label: "All" },
            { value: "running", label: `In progress${counts.running ? ` ${counts.running}` : ""}` },
            { value: "succeeded", label: "Ready" },
            { value: "failed", label: `Failed${counts.failed ? ` ${counts.failed}` : ""}` },
          ]}
        />
      </div>

      {error && <p className="mb-4 text-[13px] text-stop">{error}</p>}

      {deployments === null ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[60px]" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <EmptyState
          icon={deployments.length === 0 ? Rocket : Search}
          title={deployments.length === 0 ? "No deployments yet" : "No matches"}
          hint={
            deployments.length === 0
              ? "Create a project and ship its first deployment."
              : `Nothing matches ${query ? `"${query}"` : "these filters"}.`
          }
        />
      ) : view === "timeline" ? (
        <TrafficStrip deployments={filtered ?? []} hours={168} now={Date.now()} />
      ) : (
        <div className="space-y-7">
          {groups.map((g) => (
            <section key={g.day} aria-label={g.day}>
              <h2 className="mb-2 text-[13px] font-medium text-muted-foreground">{g.day}</h2>
              <DeploymentList>
                {g.items.map((d) => (
                  <DeploymentRow key={d.id} d={d} showProject />
                ))}
              </DeploymentList>
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}
