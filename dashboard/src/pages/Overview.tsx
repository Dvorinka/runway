import type { Deployment } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { ProjectCard } from "@/components/ProjectCard";
import { Lamp } from "@/components/brand";
import { TrafficStrip } from "@/components/viz/TrafficStrip";
import { Sparkline } from "@/components/viz/Sparkline";
import { MiniBars } from "@/components/viz/MiniBars";
import { StageBar, stageLabel } from "@/components/viz/StageBar";
import {
  Avatar,
  Button,
  EmptyState,
  EnvChip,
  PageHeader,
  Segmented,
  Skeleton,
  StatusLabel,
  deployTone,
  isFailed,
  isRunning,
} from "@/components/ui";
import { cn, cssVars, elapsed, firstLine, timeAgo } from "@/lib/utils";
import { ArrowUpRight, Plus, Rocket } from "@/components/icons";
import { ArrowDownRight, FolderPlus } from "@/components/icons-extra";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

type Window = "24" | "168";

function secs(d: Deployment) {
  return d.concluded_at ? (new Date(d.concluded_at).getTime() - new Date(d.created_at).getTime()) / 1000 : null;
}

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function fmtSecs(v: number) {
  const s = Math.round(v);
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

interface Stats {
  total: number;
  ready: number;
  failed: number;
  rate: number | null;
  build: number | null;
}

function stats(ds: Deployment[]): Stats {
  const ready = ds.filter((d) => d.conclusion === "succeeded");
  const failed = ds.filter(isFailed).length;
  const concluded = ready.length + failed;
  return {
    total: ds.length,
    ready: ready.length,
    failed,
    rate: concluded ? (ready.length / concluded) * 100 : null,
    build: median(ready.map(secs).filter((x): x is number => x !== null)),
  };
}

function bucketLabel(t: number, hourly: boolean) {
  const d = new Date(t);
  return hourly
    ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function Delta({
  cur,
  prev,
  unit,
  invert,
}: {
  cur: number | null;
  prev: number | null;
  unit: "%" | "pt" | "n";
  invert?: boolean;
}) {
  if (cur === null || prev === null) return <span className="text-[12px] text-faint">No earlier data</span>;
  if (cur === prev) return <span className="text-[12px] text-muted-foreground">Same as before</span>;
  const diff = unit === "%" ? (prev ? ((cur - prev) / prev) * 100 : null) : cur - prev;
  if (diff === null) return <span className="text-[12px] text-faint">New this window</span>;
  const r = Math.round(diff);
  if (r === 0) return <span className="text-[12px] text-muted-foreground">Same as before</span>;
  const up = r > 0;
  const good = invert ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[12px] font-medium", good ? "text-go" : "text-stop")}>
      <Icon className="h-3.5 w-3.5" />
      <span className="sr-only">{up ? "Increased" : "Decreased"}</span>
      {Math.abs(r)}
      {unit === "%" ? "%" : unit === "pt" ? " pt" : ""}
      <span className="ml-1 font-normal text-muted-foreground">vs previous</span>
    </span>
  );
}

function Tile({
  i,
  label,
  value,
  delta,
  chart,
}: {
  i: number;
  label: string;
  value: string;
  delta: React.ReactNode;
  chart: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col justify-between gap-2.5 p-3.5 sm:p-4">
      <div>
        <div className="text-[12.5px] text-muted-foreground">{label}</div>
        <div className="figure-in designator mt-1 text-[34px] text-foreground" style={cssVars({ "--i": i })}>
          {value}
        </div>
        <div className="mt-1 h-[18px] truncate">{delta}</div>
      </div>
      {chart}
    </div>
  );
}

/** What is rolling right now, with where each one is in the pipeline. */
function InFlightBoard({ running }: { running: Deployment[] }) {
  return (
    <section className="surface flex flex-col overflow-hidden rounded-panel" aria-labelledby="in-flight-h">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 id="in-flight-h" className="flex items-center gap-2 text-[14px] font-semibold">
          <Lamp tone={running.length ? "intent" : "off"} size={7} pulse={running.length > 0} />
          In flight
        </h2>
        <span className="font-mono text-[12px] text-muted-foreground tabular">{running.length}</span>
      </div>
      {running.length === 0 ? (
        <p className="plate flex flex-1 items-center justify-center px-4 py-8 text-[13px] text-muted-foreground">
          Nothing is deploying right now.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {running.slice(0, 4).map((d) => (
            <li key={d.id}>
              <Link to={`/deployments/${d.id}`} className="block px-4 py-3 transition-colors hover:bg-foreground/[0.03]">
                <div className="flex items-center gap-2.5">
                  <Avatar kind="project" id={d.project_id} name={d.project_name ?? "?"} className="h-6 w-6 rounded-[6px] text-[10px]" />
                  <span className="min-w-0 truncate text-[13.5px] font-semibold">{d.project_name}</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">
                    {firstLine(d.commit_meta?.message) || d.commit_sha.slice(0, 7)}
                  </span>
                  <span className="font-mono text-[12px] text-brand-ink tabular">{elapsed(d.created_at)}</span>
                </div>
                <div className="mt-2.5 flex items-center gap-3 pl-[34px]">
                  <StageBar status={d.status} className="flex-1" />
                  <span className="w-[64px] text-right text-[11.5px] font-medium text-brand-ink">{stageLabel(d.status)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {running.length > 4 && (
        <Link
          to="/deployments"
          className="border-t border-border px-4 py-2 text-center text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.03] hover:text-foreground"
        >
          {running.length - 4} more in flight
        </Link>
      )}
    </section>
  );
}

/** Production sites that stopped serving, and environments whose
 *  newest deployment failed. */
function AttentionBoard({ attention }: { attention: Deployment[] }) {
  return (
    <section className="surface flex flex-col overflow-hidden rounded-panel" aria-labelledby="attention-h">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 id="attention-h" className="flex items-center gap-2 text-[14px] font-semibold">
          <Lamp tone={attention.length ? "hold" : "go"} size={7} />
          Needs a look
        </h2>
        <span className="font-mono text-[12px] text-muted-foreground tabular">{attention.length}</span>
      </div>
      {attention.length === 0 ? (
        <p className="plate flex flex-1 items-center justify-center px-4 py-8 text-[13px] text-muted-foreground">
          Every production site is serving.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {attention.slice(0, 4).map((d) => (
            <li key={d.id}>
              <Link to={`/deployments/${d.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-foreground/[0.03]">
                <Avatar kind="project" id={d.project_id} name={d.project_name ?? "?"} className="h-6 w-6 rounded-[6px] text-[10px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13.5px] font-semibold">{d.project_name}</span>
                    <EnvChip env={d.environment_id} className="h-[18px] text-[10.5px]" />
                  </div>
                  <div className="truncate text-[12.5px] text-muted-foreground">
                    {firstLine(d.commit_meta?.message) || d.commit_sha.slice(0, 7)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <StatusLabel d={d} className="text-[12.5px]" />
                  <div className="text-[11.5px] text-faint">{timeAgo(d.created_at)}</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {attention.length > 4 && (
        <Link
          to="/deployments"
          className="border-t border-border px-4 py-2 text-center text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.03] hover:text-foreground"
        >
          {attention.length - 4} more need a look
        </Link>
      )}
    </section>
  );
}

export default function Overview() {
  const nav = useNavigate();
  const { projects, deployments } = useTowerData();
  const [win, setWin] = useState<Window>("24");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deployments) setNow(Date.now());
  }, [deployments]);

  const hours = Number(win);

  const { cur, prev, series } = useMemo(() => {
    const span = hours * 3600_000;
    const at = (d: Deployment) => new Date(d.created_at).getTime();
    const all = deployments ?? [];
    const curD = all.filter((d) => now - at(d) < span);
    const prevD = all.filter((d) => now - at(d) >= span && now - at(d) < 2 * span);
    const hourly = hours <= 24;
    const n = hourly ? 24 : 28;
    const step = span / n;
    const buckets = Array.from({ length: n }, () => [] as Deployment[]);
    for (const d of curD) {
      const i = Math.min(n - 1, Math.floor((at(d) - (now - span)) / step));
      if (i >= 0) buckets[i].push(d);
    }
    const s = buckets.map((b, i) => ({ label: bucketLabel(now - span + i * step, hourly), st: stats(b) }));
    return {
      cur: stats(curD),
      prev: prevD.length ? stats(prevD) : null,
      series: {
        bars: s.map((b) => ({ label: b.label, ready: b.st.ready, failed: b.st.failed, other: b.st.total - b.st.ready - b.st.failed })),
        rate: s.map((b) => ({ label: b.label, value: b.st.rate === null ? null : Math.round(b.st.rate) })),
        failed: s.map((b) => ({ label: b.label, value: b.st.failed })),
        build: s.map((b) => ({ label: b.label, value: b.st.build })),
      },
    };
  }, [deployments, now, hours]);

  const running = useMemo(() => deployments?.filter((d) => isRunning(d.status, d.conclusion)) ?? [], [deployments]);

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

  const windowLabel = hours <= 24 ? "the last 24 hours" : "the last 7 days";

  return (
    <div className="page-enter mx-auto max-w-[1240px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Overview"
        description={`Every project on this instance over ${windowLabel}.`}
        actions={
          <>
            <Segmented
              label="Time window"
              value={win}
              onChange={setWin}
              options={[
                { value: "24", label: "24 hours" },
                { value: "168", label: "7 days" },
              ]}
            />
            <Button size="sm" variant="brand" onClick={() => nav("/projects?new=1")}>
              <Plus /> New project
            </Button>
          </>
        }
      />

      {deployments === null ? (
        <Skeleton className="mb-6 h-[178px] rounded-panel" />
      ) : (
        <section
          aria-label="Figures"
          data-testid="figures"
          className="surface mb-6 grid grid-cols-2 overflow-hidden rounded-panel lg:grid-cols-4 [&>*]:border-border max-lg:[&>*:nth-child(-n+2)]:border-b max-lg:[&>*:nth-child(odd)]:border-r lg:[&>*:not(:last-child)]:border-r"
        >
          <Tile
            i={0}
            label="Deployments"
            value={String(cur.total)}
            delta={<Delta cur={cur.total} prev={prev?.total ?? null} unit="%" />}
            chart={<MiniBars buckets={series.bars} label="Deployments per period, by outcome" />}
          />
          <Tile
            i={1}
            label="Ready"
            value={cur.rate === null ? "–" : `${Math.round(cur.rate)}%`}
            delta={<Delta cur={cur.rate} prev={prev?.rate ?? null} unit="pt" />}
            chart={
              <Sparkline points={series.rate} color="var(--rw-go)" format={(v) => `${v}%`} label="Ready rate over time" height={40} />
            }
          />
          <Tile
            i={2}
            label="Failed"
            value={String(cur.failed)}
            delta={<Delta cur={cur.failed} prev={prev?.failed ?? null} unit="n" invert />}
            chart={<Sparkline points={series.failed} color="var(--rw-stop)" label="Failed deployments over time" height={40} />}
          />
          <Tile
            i={3}
            label="Median build"
            value={cur.build === null ? "–" : fmtSecs(cur.build)}
            delta={<Delta cur={cur.build} prev={prev?.build ?? null} unit="%" invert />}
            chart={<Sparkline points={series.build} color="var(--rw-ink)" format={fmtSecs} label="Median build time over time" height={40} />}
          />
        </section>
      )}

      <section aria-labelledby="traffic" className="mb-6 min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="traffic" className="text-[15px] font-semibold">
            Traffic
          </h2>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-muted-foreground">
            {(
              [
                ["go", "Ready"],
                ["stop", "Failed"],
                ["hold", "Needs a look"],
                ["intent", "Deploying"],
              ] as const
            ).map(([t, l]) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <Lamp tone={t} size={6} /> {l}
              </span>
            ))}
          </div>
        </div>
        {deployments === null ? (
          <Skeleton className="h-[236px] rounded-panel" />
        ) : (
          <TrafficStrip deployments={deployments} hours={hours} now={now} />
        )}
      </section>

      {deployments === null ? (
        <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Skeleton className="h-[180px] rounded-panel" />
          <Skeleton className="h-[180px] rounded-panel" />
        </div>
      ) : running.length === 0 && attention.length === 0 ? (
        <section
          aria-label="Tower status"
          className="surface mb-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-panel px-4 py-3 text-[13px]"
        >
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Lamp tone="off" size={7} />
            <span className="font-medium text-foreground">In flight:</span> 0, runway clear
          </span>
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Lamp tone="go" size={7} />
            <span className="font-medium text-foreground">Production:</span> every site is serving
          </span>
        </section>
      ) : (
        <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <InFlightBoard running={running} />
          <AttentionBoard attention={attention} />
        </div>
      )}

      <section aria-labelledby="projects-h" className="mb-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="projects-h" className="text-[15px] font-semibold">
            Projects
          </h2>
          <Link to="/projects" className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
            All projects
          </Link>
        </div>
        {projects === null ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[258px] rounded-panel" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <EmptyState icon={FolderPlus} title="No projects yet" hint="Connect a repository or upload a build.">
            <Button size="sm" variant="brand" onClick={() => nav("/projects?new=1")}>
              <Plus /> New project
            </Button>
          </EmptyState>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {projects.slice(0, 6).map((p) => (
              <ProjectCard key={p.id} p={p} deps={byProject.get(p.id) ?? []} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="recent-h">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="recent-h" className="text-[15px] font-semibold">
            Recent deployments
          </h2>
          <Link to="/deployments" className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
            View all
          </Link>
        </div>
        {deployments === null ? (
          <Skeleton className="h-[260px]" />
        ) : deployments.length === 0 ? (
          <EmptyState icon={Rocket} title="Nothing deployed yet" hint="Push to a linked repository, or drop a build onto a project." />
        ) : (
          <DeploymentList>
            {deployments.slice(0, 8).map((d) => (
              <DeploymentRow key={d.id} d={d} showProject />
            ))}
          </DeploymentList>
        )}
      </section>
    </div>
  );
}
