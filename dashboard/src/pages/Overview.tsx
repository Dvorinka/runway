import { api, type Deployment, type Project } from "@/lib/api";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { TrafficStrip } from "@/components/viz/TrafficStrip";
import { RunwayStrip } from "@/components/viz/RunwayStrip";
import { Avatar, Button, EmptyState, PageHeader, Segmented, Skeleton, StatusLabel, deployTone, isFailed, isRunning } from "@/components/ui";
import { cn } from "@/lib/utils";
import { AlertTriangle, FolderPlus, Plus, Rocket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";


function Figure({
  value,
  label,
  tone,
}: {
  value: string;
  label: string;
  tone?: "intent" | "stop";
}) {
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "designator text-[34px] text-foreground",
          tone === "intent" && "text-brand-ink",
          tone === "stop" && "text-stop",
        )}
      >
        {value}
      </div>
      <div className="mt-1 text-[12.5px] text-muted-foreground">{label}</div>
    </div>
  );
}

export default function Overview() {
  const nav = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [deployments, setDeployments] = useState<Deployment[] | null>(null);
  const [hours, setHours] = useState<"24" | "168">("24");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    api.projects().then((r) => setProjects(r.projects)).catch(() => setProjects([]));
    const load = () =>
      api
        .deploymentsIndex({ hours: 168, limit: 500 })
        .then((r) => {
          setDeployments(r.deployments);
          setNow(Date.now());
        })
        .catch(() => setDeployments((d) => d ?? []));
    load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  const span = Number(hours) * 3600_000;
  const windowed = useMemo(
    () => deployments?.filter((d) => now - new Date(d.created_at).getTime() < span) ?? [],
    [deployments, now, span],
  );
  const running = deployments?.filter((d) => isRunning(d.status, d.conclusion)) ?? [];
  const landed = windowed.filter((d) => d.conclusion === "succeeded").length;
  const failed = windowed.filter(isFailed).length;
  const concluded = landed + failed;
  const rate = concluded ? Math.round((landed / concluded) * 100) : null;

  const byProject = useMemo(() => {
    const m = new Map<string, Deployment[]>();
    for (const d of deployments ?? []) {
      const list = m.get(d.project_id) ?? [];
      list.push(d);
      m.set(d.project_id, list);
    }
    return m;
  }, [deployments]);

  // Needs a look: production containers that stopped serving, and
  // projects whose newest deployment on an environment failed.
  const attention = useMemo(() => {
    const out: Deployment[] = [];
    const seen = new Set<string>();
    for (const d of deployments ?? []) {
      const key = `${d.project_id}:${d.environment_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (isFailed(d)) out.push(d);
      else if (d.conclusion === "succeeded" && deployTone(d) !== "go" && deployTone(d) !== "off") out.push(d);
    }
    return out;
  }, [deployments]);

  return (
    <div className="page-enter mx-auto max-w-[1180px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Overview"
        description="Deployments across every project, as they happen."
        actions={
          <Button size="sm" variant="outline" onClick={() => nav("/projects?new=1")}>
            <Plus /> New project
          </Button>
        }
      />

      <section aria-labelledby="traffic" className="mb-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="flex flex-wrap gap-x-10 gap-y-4">
            <Figure value={deployments ? String(windowed.length) : "–"} label="Deployments" />
            <Figure value={rate === null ? "–" : `${rate}%`} label="Ready" />
            <Figure value={deployments ? String(failed) : "–"} label="Failed" tone={failed ? "stop" : undefined} />
            <Figure
              value={deployments ? String(running.length) : "–"}
              label="In progress"
              tone={running.length ? "intent" : undefined}
            />
          </div>
          <div className="flex items-center gap-3">
            <h2 id="traffic" className="sr-only">
              Traffic
            </h2>
            <Segmented
              label="Time window"
              value={hours}
              onChange={setHours}
              options={[
                { value: "24", label: "24 hours" },
                { value: "168", label: "7 days" },
              ]}
            />
          </div>
        </div>
        {deployments === null ? (
          <Skeleton className="h-[188px] rounded-panel" />
        ) : (
          <TrafficStrip deployments={deployments} hours={Number(hours)} now={now} />
        )}
      </section>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-10">
          {attention.length > 0 && (
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold">
                <AlertTriangle className="h-4 w-4 text-hold" />
                Needs a look
                <span className="font-mono text-[12px] font-normal text-muted-foreground">
                  {attention.length}
                </span>
              </h2>
              <DeploymentList className="border-hold/30">
                {attention.map((d) => (
                  <DeploymentRow key={d.id} d={d} showProject />
                ))}
              </DeploymentList>
            </section>
          )}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">Recent deployments</h2>
              <Link to="/deployments" className="text-[13px] text-muted-foreground hover:text-foreground">
                View all
              </Link>
            </div>
            {deployments === null ? (
              <Skeleton className="h-[260px]" />
            ) : deployments.length === 0 ? (
              <EmptyState
                icon={Rocket}
                title="Nothing deployed yet"
                hint="Push to a linked repository, or drop a build onto a project."
              />
            ) : (
              <DeploymentList>
                {deployments.slice(0, 10).map((d) => (
                  <DeploymentRow key={d.id} d={d} showProject />
                ))}
              </DeploymentList>
            )}
          </section>
        </div>

        <aside className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Projects</h2>
            <Link to="/projects" className="text-[13px] text-muted-foreground hover:text-foreground">
              All projects
            </Link>
          </div>
          {projects === null ? (
            <Skeleton className="h-[240px]" />
          ) : projects.length === 0 ? (
            <EmptyState icon={FolderPlus} title="No projects yet" hint="Connect a repository or upload a build.">
              <Button size="sm" onClick={() => nav("/projects?new=1")}>
                New project
              </Button>
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
              {projects.slice(0, 8).map((p) => {
                const deps = byProject.get(p.id) ?? (p.latest_deployment ? [p.latest_deployment] : []);
                const latest = deps[0] ?? p.latest_deployment ?? null;
                return (
                  <li key={p.id}>
                    <Link
                      to={`/projects/${p.id}`}
                      className="block px-4 py-3 transition-colors hover:bg-raised/70"
                    >
                      <div className="flex items-center gap-2.5">
                        <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 text-[10px]" />
                        <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{p.name}</span>
                        {latest && <StatusLabel d={latest} className="text-[12px]" />}
                      </div>
                      <RunwayStrip deployments={deps} className="mt-2.5" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
