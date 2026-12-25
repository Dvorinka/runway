import { api, type Deployment, type Project, type Team, type Usage } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { prefetchRoute } from "@/lib/prefetch";
import { Avatar, ComboBox, EmptyState, PageHeader, Segmented, Skeleton, isFailed } from "@/components/ui";
import { cn, fmtBytes } from "@/lib/utils";
import { PieChart } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

type Days = "7" | "30" | "90";

const minutes = (s: number) => (s < 60 && s > 0 ? `${Math.round(s)}s` : `${Math.round(s / 60).toLocaleString()}m`);

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="px-4 py-4">
      <dt className="text-[12.5px] text-muted-foreground">{label}</dt>
      <dd className="designator mt-1 text-[30px] leading-none">{value}</dd>
      {sub && <dd className="mt-1.5 text-[12px] text-muted-foreground">{sub}</dd>}
    </div>
  );
}

/** Deployments per day, stacked Ready / Failed / other with hover popover. */
function DailyChart({ deps, days }: { deps: Deployment[]; days: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const buckets = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const out = Array.from({ length: days }, (_, i) => {
      const d = new Date(start);
      d.setDate(d.getDate() - (days - 1 - i));
      return { date: d, ok: 0, fail: 0, other: 0 };
    });
    for (const d of deps) {
      const t = new Date(d.created_at);
      t.setHours(0, 0, 0, 0);
      const idx = days - 1 - Math.round((start.getTime() - t.getTime()) / 86_400_000);
      const b = out[idx];
      if (!b) continue;
      if (d.conclusion === "succeeded") b.ok++;
      else if (isFailed(d)) b.fail++;
      else b.other++;
    }
    return out;
  }, [deps, days]);
  const peak = Math.max(1, ...buckets.map((b) => b.ok + b.fail + b.other));
  const total = buckets.reduce((n, b) => n + b.ok + b.fail + b.other, 0);
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const h = hover !== null ? buckets[hover] : null;
  const at = hover !== null ? ((hover + 0.5) / buckets.length) * 100 : 0;

  return (
    <figure className="surface rounded-panel p-4 sm:p-5">
      <figcaption className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[14px] font-semibold">Deployments per day</span>
        <span className="flex items-center gap-3 text-[12px] text-muted-foreground">
          {(
            [
              ["Ready", "var(--rw-go)"],
              ["Failed", "var(--rw-stop)"],
              ["Other", "var(--rw-faint)"],
            ] as const
          ).map(([k, c]) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[2px]" style={{ background: c }} />
              {k}
            </span>
          ))}
        </span>
      </figcaption>
      <div className="relative" onPointerLeave={() => setHover(null)}>
        <div
          className="flex h-40 items-end gap-[3px]"
          role="img"
          aria-label={`${total} deployments over the last ${days} days, peak ${peak} in a day`}
        >
          {buckets.map((b, i) => {
            const n = b.ok + b.fail + b.other;
            return (
              <div
                key={b.date.toISOString()}
                className="relative flex h-full min-w-0 flex-1 flex-col justify-end"
                onPointerEnter={() => setHover(i)}
              >
                <div
                  className={cn("flex flex-col-reverse gap-[2px] transition-opacity", hover !== null && hover !== i && "opacity-45")}
                  style={{ height: `${(n / peak) * 100}%` }}
                >
                  {b.ok > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.ok, background: "var(--rw-go)" }} />}
                  {b.fail > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.fail, background: "var(--rw-stop)" }} />}
                  {b.other > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.other, background: "var(--rw-faint)" }} />}
                </div>
                {n === 0 && <span className="h-[2px] rounded-full bg-border" />}
              </div>
            );
          })}
        </div>
        {h && (
          <div
            className={cn(
              "pointer-events-none absolute bottom-full z-20 mb-1.5 whitespace-nowrap rounded-[6px] bg-primary px-2.5 py-1.5 text-[11.5px] text-primary-foreground shadow-float",
              at > 70 ? "-translate-x-full" : at < 30 ? "" : "-translate-x-1/2",
            )}
            style={{ left: `${at}%` }}
          >
            <div className="mb-0.5 opacity-70">{fmt(h.date)}</div>
            {[
              ["Ready", h.ok, "bg-go"],
              ["Failed", h.fail, "bg-stop"],
              ["Other", h.other, "bg-faint"],
            ].map(([name, val, cls]) => (
              <div key={String(name)} className="flex justify-between gap-4">
                <span className="flex items-center gap-1.5">
                  <i className={cn("h-2 w-2 rounded-[2px]", cls)} />
                  {name}
                </span>
                <span className="font-mono font-semibold tabular">{val}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex justify-between font-mono text-[11px] text-faint">
        <span>{fmt(buckets[0].date)}</span>
        <span>{fmt(buckets[Math.floor(buckets.length / 2)].date)}</span>
        <span>Today</span>
      </div>
    </figure>
  );
}

function Bar({ value, max, className }: { value: number; max: number; className?: string }) {
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-sunken">
      <span className={cn("block h-full rounded-full bg-foreground", className)} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </span>
  );
}

export default function UsagePage() {
  const { projects: towerProjects } = useTowerData();
  const projects = towerProjects ?? [];
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [teamId, setTeamId] = useState<string>("");
  const [days, setDays] = useState<Days>("30");
  const [total, setTotal] = useState<Usage | null>(null);
  const [rows, setRows] = useState<{ p: Project; u: Usage }[] | null>(null);
  const [deps, setDeps] = useState<Deployment[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .teams()
      .then((r) => {
        setTeams(r.teams);
        setTeamId((t) => t || r.teams[0]?.id || "");
      })
      .catch((e) => setError(e.message));
  }, []);

  const teamProjects = useMemo(() => projects.filter((p) => p.team_id === teamId), [projects, teamId]);

  useEffect(() => {
    if (!teamId) return;
    let gone = false;
    const n = Number(days);
    setTotal(null);
    setRows(null);
    api
      .teamUsage(teamId, n)
      .then((u) => {
        if (gone) return;
        setTotal(u);
        if (u.projects) {
          const byId = new Map(teamProjects.map((p) => [p.id, p]));
          setRows(
            u.projects.flatMap((pu) => {
              const p = byId.get(pu.project_id);
              if (!p) return [];
              const row: Usage = {
                days: u.days,
                deployments: pu.deployments,
                succeeded: pu.succeeded,
                failed: pu.failed,
                build_seconds: pu.build_seconds,
                artifact_bytes: pu.artifact_bytes,
                image_bytes: pu.image_bytes,
                bandwidth_bytes: pu.bandwidth_bytes,
              };
              return [{ p, u: row }];
            }),
          );
        } else {
          setRows([]);
        }
      })
      .catch((e) => !gone && setError(e.message));
    api
      .deploymentsIndex({ hours: n * 24, limit: 500 })
      .then((r) => !gone && setDeps(r.deployments.filter((d) => teamProjects.some((p) => p.id === d.project_id))))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [teamId, days, teamProjects]);

  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => b.u.build_seconds - a.u.build_seconds), [rows]);
  const max = useMemo(
    () => ({
      deps: Math.max(0, ...sorted.map((r) => r.u.deployments)),
      build: Math.max(0, ...sorted.map((r) => r.u.build_seconds)),
      bw: Math.max(0, ...sorted.map((r) => r.u.bandwidth_bytes)),
    }),
    [sorted],
  );

  if (teams && teams.length === 0) {
    return (
      <div className="page-enter mx-auto max-w-[1100px] px-4 pt-8 sm:px-8">
        <EmptyState icon={PieChart} title="No teams yet" hint="Usage is rolled up per team." />
      </div>
    );
  }

  const rate = total && total.succeeded + total.failed ? Math.round((total.succeeded / (total.succeeded + total.failed)) * 100) : null;

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Usage"
        description="What your team's projects built, stored and served."
        actions={
          <>
            {teams && teams.length > 1 && (
              <ComboBox
                value={teamId}
                onChange={setTeamId}
                options={teams.map((t) => ({ value: t.id, label: t.name, hint: t.role }))}
                placeholder="Select team…"
                searchPlaceholder="Filter teams…"
                className="w-44"
              />
            )}
            <Segmented
              label="Time window"
              value={days}
              onChange={setDays}
              options={[
                { value: "7", label: "7 days" },
                { value: "30", label: "30 days" },
                { value: "90", label: "90 days" },
              ]}
            />
          </>
        }
      />
      {error && <p className="mb-4 text-[13px] text-stop">{error}</p>}

      {total === null ? (
        <Skeleton className="mb-6 h-[104px] rounded-panel" />
      ) : (
        <dl className="surface mb-6 grid grid-cols-2 divide-border overflow-hidden rounded-panel md:grid-cols-4 md:divide-x [&>*:nth-child(n+3)]:border-t md:[&>*:nth-child(n+3)]:border-t-0 [&>*:nth-child(even)]:border-l md:[&>*:nth-child(even)]:border-l-0">
          <Figure label="Deployments" value={total.deployments.toLocaleString()} sub={`${total.succeeded} ready, ${total.failed} failed`} />
          <Figure label="Ready rate" value={rate === null ? "–" : `${rate}%`} sub="Of concluded deployments" />
          <Figure label="Build time" value={minutes(total.build_seconds)} sub="Queue to conclusion" />
          <Figure label="Bandwidth" value={fmtBytes(total.bandwidth_bytes)} sub={`Artifacts ${fmtBytes(total.artifact_bytes)}, images ${fmtBytes(total.image_bytes)}`} />
        </dl>
      )}

      <DailyChart deps={deps} days={Number(days)} />

      <section className="mt-8" aria-labelledby="by-project">
        <h2 id="by-project" className="mb-3 text-[15px] font-semibold">
          By project
        </h2>
        {rows === null ? (
          <Skeleton className="h-40 rounded-panel" />
        ) : sorted.length === 0 ? (
          <EmptyState icon={PieChart} title="No projects in this team" hint="Create a project to see build and bandwidth usage." />
        ) : (
          <div className="surface overflow-x-auto rounded-panel">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Project</th>
                  <th className="w-[22%] px-4 py-2.5 font-medium">Deployments</th>
                  <th className="w-[22%] px-4 py-2.5 font-medium">Build time</th>
                  <th className="w-[22%] px-4 py-2.5 font-medium">Bandwidth</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sorted.map(({ p, u }) => {
                  const concluded = u.succeeded + u.failed;
                  return (
                    <tr key={p.id} className="transition-colors hover:bg-accent/60">
                      <td className="px-4 py-3">
                        <Link
                          to={`/projects/${p.id}`}
                          onPointerEnter={() => prefetchRoute(`/projects/${p.id}`)}
                          className="flex min-w-0 items-center gap-2.5 font-medium hover:underline"
                        >
                          <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 text-[11px]" />
                          <span className="truncate">{p.name}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 font-mono text-[12.5px]">
                          {u.deployments}
                          {concluded > 0 && u.failed > 0 && <span className="text-[11.5px] text-stop">{u.failed} failed</span>}
                        </div>
                        <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                          <span className="h-full bg-go" style={{ width: `${max.deps ? (u.succeeded / max.deps) * 100 : 0}%` }} />
                          <span className="h-full bg-stop" style={{ width: `${max.deps ? (u.failed / max.deps) * 100 : 0}%` }} />
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="mb-1.5 font-mono text-[12.5px]">{minutes(u.build_seconds)}</div>
                        <Bar value={u.build_seconds} max={max.build} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="mb-1.5 font-mono text-[12.5px]">{fmtBytes(u.bandwidth_bytes)}</div>
                        <Bar value={u.bandwidth_bytes} max={max.bw} className="bg-taxi" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
