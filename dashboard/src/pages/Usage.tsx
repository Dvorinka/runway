import { api, type Deployment, type Project, type Team, type Usage } from "@/lib/api";
import { Avatar, EmptyState, PageHeader, Segmented, Skeleton, isFailed } from "@/components/ui";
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

/** Deployments per day, stacked Ready / Failed / other. */
function DailyChart({ deps, days }: { deps: Deployment[]; days: number }) {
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
      <div
        className="flex h-40 items-end gap-[3px]"
        role="img"
        aria-label={`${total} deployments over the last ${days} days, peak ${peak} in a day`}
      >
        {buckets.map((b) => {
          const n = b.ok + b.fail + b.other;
          return (
            <div
              key={b.date.toISOString()}
              className="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
              title={`${fmt(b.date)}: ${n} deployment${n === 1 ? "" : "s"}${b.fail ? `, ${b.fail} failed` : ""}`}
            >
              <div className="flex flex-col-reverse gap-[2px]" style={{ height: `${(n / peak) * 100}%` }}>
                {b.ok > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.ok, background: "var(--rw-go)" }} />}
                {b.fail > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.fail, background: "var(--rw-stop)" }} />}
                {b.other > 0 && <span className="min-h-[2px] rounded-[3px]" style={{ flexGrow: b.other, background: "var(--rw-faint)" }} />}
              </div>
              {n === 0 && <span className="h-[2px] rounded-full bg-border" />}
              <span className="pointer-events-none absolute inset-x-0 bottom-0 top-0 rounded-[3px] opacity-0 ring-1 ring-rule-strong transition-opacity group-hover:opacity-100" />
            </div>
          );
        })}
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
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [teamId, setTeamId] = useState<string>("");
  const [days, setDays] = useState<Days>("30");
  const [projects, setProjects] = useState<Project[]>([]);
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
    api.projects().then((r) => setProjects(r.projects)).catch(() => {});
  }, []);

  const teamProjects = useMemo(() => projects.filter((p) => p.team_id === teamId), [projects, teamId]);

  useEffect(() => {
    if (!teamId) return;
    let gone = false;
    const n = Number(days);
    setTotal(null);
    setRows(null);
    api.teamUsage(teamId, n).then((u) => !gone && setTotal(u)).catch((e) => !gone && setError(e.message));
    Promise.all(teamProjects.map((p) => api.projectUsage(p.id, n).then((u) => ({ p, u })).catch(() => null))).then(
      (r) => !gone && setRows(r.filter((x): x is { p: Project; u: Usage } => x !== null)),
    );
    // shortcut: the daily chart reads the newest 500 deployments in the
    // window; past that it undercounts the oldest days.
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
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                aria-label="Team"
                className="h-8 rounded-control border border-border bg-card px-2.5 text-[13px] focus:border-brand focus:outline-none"
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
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
        <Skeleton className="mb-6 h-[104px] rounded-card" />
      ) : (
        <dl className="mb-6 grid grid-cols-2 divide-border overflow-hidden surface rounded-panel md:grid-cols-4 md:divide-x [&>*:nth-child(n+3)]:border-t md:[&>*:nth-child(n+3)]:border-t-0 [&>*:nth-child(even)]:border-l md:[&>*:nth-child(even)]:border-l-0">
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
          <Skeleton className="h-40 rounded-card" />
        ) : sorted.length === 0 ? (
          <p className="rounded-card border border-dashed border-rule-strong px-4 py-8 text-center text-[13.5px] text-muted-foreground">
            This team has no projects yet.
          </p>
        ) : (
          <div className="overflow-x-auto surface rounded-panel">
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
                        <Link to={`/projects/${p.id}`} className="flex min-w-0 items-center gap-2.5 font-medium hover:underline">
                          <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 text-[11px]" />
                          <span className="truncate">{p.name}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 font-mono text-[12.5px]">
                          {u.deployments}
                          {concluded > 0 && u.failed > 0 && <span className="text-[11.5px] text-stop">{u.failed} failed</span>}
                        </div>
                        {/* Ready and Failed share one track. */}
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
