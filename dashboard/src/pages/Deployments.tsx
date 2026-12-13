import { api, type Deployment } from "@/lib/api";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { ApproachLights } from "@/components/brand";
import { Avatar, EmptyState, Input, PageHeader, Segmented, Skeleton, isFailed, isRunning } from "@/components/ui";
import { cn, groupByDay } from "@/lib/utils";
import { Rocket, Search, X } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const FILTERS = ["all", "running", "succeeded", "failed"] as const;
type Filter = (typeof FILTERS)[number];

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-[background-color,color,box-shadow] duration-150 active:scale-[0.96]",
        on ? "bg-foreground text-background" : "surface text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export default function Deployments() {
  const [deployments, setDeployments] = useState<Deployment[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const filter: Filter = raw === "running" || raw === "succeeded" || raw === "failed" ? raw : "all";
  const setFilter = (f: Filter) => {
    const next = new URLSearchParams(params);
    if (f === "all") next.delete("status");
    else next.set("status", f);
    setParams(next, { replace: true });
  };
  const [envs, setEnvs] = useState<Set<string>>(new Set());
  const [projs, setProjs] = useState<Set<string>>(new Set());

  const envChoices = useMemo(() => [...new Set(deployments?.map((d) => d.environment_id) ?? [])].sort(), [deployments]);
  const projIds = useMemo(
    () => new Map((deployments ?? []).map((d) => [d.project_name ?? "", d.project_id])),
    [deployments],
  );
  const projChoices = useMemo(
    () => [...new Set(deployments?.map((d) => d.project_name).filter(Boolean) as string[])].sort(),
    [deployments],
  );
  const toggle = (set: Set<string>, v: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    apply(next);
  };

  useEffect(() => {
    const load = () =>
      document.visibilityState === "visible" &&
      api
        .deploymentsIndex({ limit: 200 })
        .then((r) => setDeployments(r.deployments))
        .catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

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
        if (envs.size > 0 && !envs.has(d.environment_id)) return false;
        if (projs.size > 0 && !projs.has(d.project_name ?? "")) return false;
        const q = query.toLowerCase();
        return (
          !q ||
          (d.project_name ?? "").toLowerCase().includes(q) ||
          (d.commit_meta?.message ?? "").toLowerCase().includes(q) ||
          d.commit_sha.toLowerCase().includes(q) ||
          d.branch.toLowerCase().includes(q)
        );
      }),
    [deployments, query, filter, envs, projs],
  );
  const groups = useMemo(() => groupByDay(filtered ?? []), [filtered]);
  const narrowed = envs.size > 0 || projs.size > 0 || !!query;

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Deployments"
        description="Every build and promotion across your projects. Refreshes every 10 seconds."
        actions={
          counts.running > 0 && (
            <span className="inline-flex items-center gap-2 text-[13px] font-medium text-brand-ink">
              <ApproachLights count={5} size={5} />
              {counts.running} in progress
            </span>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Filter by status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "running", label: `In progress${counts.running ? ` ${counts.running}` : ""}` },
            { value: "succeeded", label: "Ready" },
            { value: "failed", label: `Failed${counts.failed ? ` ${counts.failed}` : ""}` },
          ]}
        />
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Project, commit, branch"
            aria-label="Search deployments"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {(envChoices.length > 1 || projChoices.length > 1) && (
        <div className="mb-6 flex flex-wrap items-center gap-1.5">
          {projChoices.length > 1 &&
            projChoices.map((p) => (
              <Chip key={p} on={projs.has(p)} onClick={() => toggle(projs, p, setProjs)}>
                {projIds.get(p) && <Avatar kind="project" id={projIds.get(p) ?? ""} name={p} className="-ml-1 h-4 w-4 rounded-full text-[8px]" />}
                {p}
              </Chip>
            ))}
          {projChoices.length > 1 && envChoices.length > 1 && <span className="mx-1 h-4 w-px bg-border" aria-hidden />}
          {envChoices.length > 1 &&
            envChoices.map((e) => (
              <Chip key={e} on={envs.has(e)} onClick={() => toggle(envs, e, setEnvs)}>
                <span className="font-mono">{e === "prod" ? "production" : e}</span>
              </Chip>
            ))}
          {narrowed && (
            <button
              onClick={() => {
                setEnvs(new Set());
                setProjs(new Set());
                setQuery("");
              }}
              className="ml-1 inline-flex h-7 items-center gap-1 px-1.5 text-[12.5px] text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" /> Clear
            </button>
          )}
        </div>
      )}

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
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.day} aria-label={g.day}>
              <h2 className="mb-2 flex items-baseline gap-2 text-[12.5px] font-medium text-muted-foreground">
                {g.day}
                <span className="font-mono text-[11.5px] text-faint">{g.items.length}</span>
              </h2>
              <DeploymentList>
                {g.items.map((d) => (
                  <DeploymentRow key={d.id} d={d} showProject />
                ))}
              </DeploymentList>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
