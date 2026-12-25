// Overview hero: every project is a lane of runway, every deployment a
// light at the moment it started, "now" is the threshold at the right.
// In-progress deployments roll toward it in orange.
import type { Deployment } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { Lamp } from "@/components/brand";
import { livery } from "@/lib/livery";
import { Avatar, deployTone, displayStatus, isRunning } from "@/components/ui";
import { cn, cssVars, firstLine, timeAgo } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

const MAX_LANES = 6;

interface Lane {
  id: string;
  name: string;
  deps: Deployment[];
}

function lanesOf(deps: Deployment[]): Lane[] {
  const map = new Map<string, Lane>();
  for (const d of deps) {
    const lane = map.get(d.project_id) ?? {
      id: d.project_id,
      name: d.project_name ?? d.project_id.slice(0, 8),
      deps: [],
    };
    lane.deps.push(d);
    map.set(d.project_id, lane);
  }
  // Busiest-recent first: the API returns newest first, so insertion
  // order already ranks lanes by their latest deployment.
  const lanes = [...map.values()];
  if (lanes.length <= MAX_LANES) return lanes;
  const head = lanes.slice(0, MAX_LANES - 1);
  const rest = lanes.slice(MAX_LANES - 1);
  return [
    ...head,
    { id: "_rest", name: `${rest.length} more`, deps: rest.flatMap((l) => l.deps) },
  ];
}

function formatCursor(ms: number, hourly: boolean): string {
  const d = new Date(ms);
  return hourly
    ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

export function TrafficStrip({
  deployments,
  hours,
  now,
}: {
  deployments: Deployment[];
  hours: number;
  now: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [cursorPct, setCursorPct] = useState<number | null>(null);
  const lanesBoxRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const pendingPct = useRef<number | null>(null);
  const span = hours * 3600_000;
  const start = now - span;
  const inWindow = deployments.filter((d) => {
    const t = new Date(d.created_at).getTime();
    return t >= start || isRunning(d.status, d.conclusion);
  });
  const runningCount = inWindow.filter((d) => isRunning(d.status, d.conclusion)).length;
  const lanes = lanesOf(inWindow);
  const pos = (iso: string) =>
    Math.min(100, Math.max(0, ((new Date(iso).getTime() - start) / span) * 100));

  const ticks =
    hours <= 24
      ? [0, 6, 12, 18, 24].map((h) => ({ at: ((24 - h) / 24) * 100, label: h ? `${h}h` : "now" }))
      : [0, 1, 2, 3, 4, 5, 6, 7].map((d) => ({
          at: ((7 - d) / 7) * 100,
          label: d ? `${d}d` : "now",
        }));

  const onMove = (e: React.PointerEvent<HTMLUListElement>) => {
    const box = lanesBoxRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pct = ((e.clientX - box.left) / box.width) * 100;
    const next = pct < 0 || pct > 100 ? null : pct;
    pendingPct.current = next;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setCursorPct(pendingPct.current);
    });
  };

  useEffect(
    () => () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  return (
    <div className="asphalt relative rounded-panel shadow-[0_1px_2px_rgb(0_0_0/0.3),0_12px_32px_-12px_rgb(0_0_0/0.5)]">
      <div aria-hidden className="pointer-events-none absolute inset-0 rounded-panel bg-[radial-gradient(90%_70%_at_100%_0%,rgb(255_77_0/0.09),transparent_60%)]" />
      <div className="relative flex items-center justify-between gap-3 border-b border-white/[0.06] px-3 py-2 text-[12px] sm:px-4">
        <span className="flex items-center gap-2 font-medium text-[#dfe5ec]">
          <Lamp tone={runningCount > 0 ? "intent" : "go"} size={7} pulse={runningCount > 0} />
          <span>{runningCount > 0 ? `${runningCount} in flight` : "Airspace clear"}</span>
        </span>
        <div className="flex items-center gap-3 font-mono text-[11px] tabular">
          {cursorPct !== null && (
            <span className="text-[#e8ecf1]">{formatCursor(start + (cursorPct / 100) * span, hours <= 24)}</span>
          )}
          <span className="text-[#8b96a7]">
            {inWindow.length} {inWindow.length === 1 ? "deployment" : "deployments"}
          </span>
        </div>
      </div>
      <div className="relative px-3 pb-2.5 pt-3 sm:px-4">
        {lanes.length === 0 && (
          <div className="flex h-[120px] items-center justify-center text-[13px] text-[#8b96a7]">
            No deployments in the last {hours <= 24 ? "24 hours" : "7 days"}.
          </div>
        )}
        {lanes.length > 0 && (
          <div className="relative">
            {/* Synchronized vertical cursor rail aligned to the track column. */}
            <div className="pointer-events-none absolute inset-y-0 left-0 right-0 grid grid-cols-[96px_1fr] gap-3 sm:grid-cols-[156px_1fr]" aria-hidden>
              <span />
              <div ref={lanesBoxRef} className="relative">
                {cursorPct !== null && (
                  <span
                    className="absolute inset-y-0 w-px bg-white/25"
                    style={{ left: `${cursorPct}%` }}
                  />
                )}
                {runningCount > 0 && (
                  <span className="absolute inset-y-0 right-0 w-[2px] rounded-full bg-brand shadow-[0_0_10px_var(--rw-intent)]" />
                )}
              </div>
            </div>
            <ul
              className="relative space-y-1.5"
              onPointerMove={onMove}
              onPointerLeave={() => setCursorPct(null)}
            >
              {lanes.map((lane) => (
                <li key={lane.id} className="grid grid-cols-[96px_1fr] items-center gap-3 sm:grid-cols-[156px_1fr]">
                  {lane.id === "_rest" ? (
                    <span className="truncate pl-[26px] text-[12px] text-[#8b96a7]">{lane.name}</span>
                  ) : (
                    <Link
                      to={`/projects/${lane.id}`}
                      onPointerEnter={() => prefetchRoute(`/projects/${lane.id}`)}
                      className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-[#dfe5ec] transition-colors hover:text-white"
                      title={lane.name}
                    >
                      <Avatar kind="project" id={lane.id} name={lane.name} className="h-[18px] w-[18px] rounded-[5px] text-[9px]" />
                      <span className="truncate">{lane.name}</span>
                    </Link>
                  )}
                  <div
                    className="relative h-8 rounded-[5px] bg-white/[0.035] shadow-[inset_2px_0_0_var(--lane)]"
                    style={cssVars({ "--lane": lane.id === "_rest" ? "transparent" : livery(lane.id).paint })}
                  >
                    <span aria-hidden className="centerline absolute inset-x-1 top-1/2 h-[2px] -translate-y-1/2 opacity-70" />
                    <span aria-hidden className="threshold absolute inset-y-0.5 right-0.5 w-1.5 opacity-50" />
                    {lane.deps.map((d) => {
                      const running = isRunning(d.status, d.conclusion);
                      const left = pos(d.created_at);
                      const s = displayStatus(d);
                      const id = `${lane.id}:${d.id}`;
                      return (
                        <span key={d.id}>
                          {running && (
                            // The takeoff roll: start → now, still in motion.
                            <span
                              aria-hidden
                              className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[linear-gradient(90deg,transparent,var(--rw-intent))]"
                              style={{ left: `${left}%`, right: 0 }}
                            />
                          )}
                          <Link
                            to={`/deployments/${d.id}`}
                            aria-label={`${lane.name} ${d.commit_sha.slice(0, 7)} ${s.label}${firstLine(d.commit_meta?.message) ? `, ${firstLine(d.commit_meta?.message)}` : ""}, ${timeAgo(d.created_at)}`}
                            aria-describedby={hover === id ? `tower-tip-${d.id}` : undefined}
                            onPointerEnter={() => {
                              setHover(id);
                              prefetchRoute(`/deployments/${d.id}`);
                            }}
                            onPointerLeave={() => setHover((h) => (h === id ? null : h))}
                            onFocus={() => {
                              setHover(id);
                              prefetchRoute(`/deployments/${d.id}`);
                            }}
                            onBlur={() => setHover((h) => (h === id ? null : h))}
                            className="group absolute top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                            style={{ left: running ? "calc(100% - 10px)" : `${left}%` }}
                          >
                            <Lamp
                              tone={deployTone(d)}
                              size={running ? 10 : 8}
                              pulse={running}
                              className="transition-transform duration-150 group-hover:scale-150"
                            />
                          </Link>
                          {hover === id && (
                            <div
                              id={`tower-tip-${d.id}`}
                              role="tooltip"
                              className={cn(
                                "pop-in pointer-events-none absolute bottom-full z-20 mb-2 w-60 rounded-card border border-white/10 bg-[#151b24] p-2.5 text-left shadow-float",
                                left > 70 || running ? "right-0" : left < 30 ? "left-0" : "-translate-x-1/2",
                              )}
                              style={left >= 30 && left <= 70 && !running ? { left: `${left}%` } : undefined}
                            >
                              <div className="flex items-center gap-2 text-[12.5px] font-medium text-white">
                                <Lamp tone={deployTone(d)} size={7} />
                                {s.label}
                                <span className="ml-auto font-mono text-[11px] text-[#8b96a7]">
                                  {d.commit_sha.slice(0, 7)}
                                </span>
                              </div>
                              {firstLine(d.commit_meta?.message) && (
                                <p className="mt-1 line-clamp-2 text-[12px] text-[#b5bfcc]">
                                  {firstLine(d.commit_meta?.message)}
                                </p>
                              )}
                              <p className="mt-1.5 font-mono text-[11px] text-[#8b96a7]">
                                {d.branch} to {d.environment_id === "prod" ? "production" : d.environment_id},{" "}
                                {timeAgo(d.created_at)}
                              </p>
                            </div>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-1.5 grid grid-cols-[96px_1fr] gap-3 sm:grid-cols-[156px_1fr]">
          <span />
          <div className="relative h-4 font-mono text-[10.5px] text-[#8b96a7]">
            {ticks.map((t, i) => (
              <span
                key={t.label}
                className={cn(
                  "absolute top-0",
                  i === 0 ? "-translate-x-full" : i === ticks.length - 1 ? "" : "-translate-x-1/2",
                  i === ticks.length - 1 && "left-0",
                )}
                style={i === ticks.length - 1 ? undefined : { left: `${t.at}%` }}
              >
                {t.label === "now" ? "now" : `−${t.label}`}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
