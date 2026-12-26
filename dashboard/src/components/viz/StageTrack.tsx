// A deployment as one bar, a leaning segment per stage. The mark on it
// takes the log back to any moment of the run.
import type { Deployment } from "@/lib/api";
import { logStream, logTime } from "@/lib/log";
import { clock, layoutStages, stageLogPrefix, stageSpans, timeToX, xToTime, type Marks, type StageKey } from "@/lib/run";
import { cn } from "@/lib/utils";
import { Lamp } from "@/components/brand";
import { isRunning } from "@/components/ui";
import { useWidth } from "@/lib/useWidth";
import { useEffect, useMemo, useRef, useState } from "react";

export interface Stage {
  key: StageKey | "live";
  label: string;
}

export const STAGES: Stage[] = [
  { key: "queued", label: "Queued" },
  { key: "prepare", label: "Building" },
  { key: "deploy", label: "Deploying" },
  { key: "finalize", label: "Finalizing" },
  { key: "live", label: "Ready" },
];

type StageState = "done" | "active" | "failed" | "stopped" | "pending";

/** Where a deployment is, from evidence on the row. */
export function stageState(
  dep: Deployment,
  marks?: Marks | null,
): { states: StageState[]; current: number; queued: boolean } {
  const ok = dep.conclusion === "succeeded";
  const failed = dep.conclusion === "failed" || (!dep.conclusion && dep.status === "fail");
  const stopped = dep.conclusion === "canceled" || dep.conclusion === "skipped";
  const running = isRunning(dep.status, dep.conclusion);
  // error.status carries the failing phase when present.
  const errPhase = typeof dep.error === "object" && dep.error ? dep.error.status : null;
  const phase = failed
    ? errPhase ??
      (dep.status === "deploy" || dep.status === "finalize" || dep.status === "prepare"
        ? dep.status
        : "prepare")
    : dep.status;
  // The worker writes a `prepare` step marker when it claims the job;
  // until then a `prepare` row is still queued.
  const queued = running && dep.status === "prepare" && !!marks && !marks.prepare;
  const idx = queued ? 0 : Math.max(1, ["queued", "prepare", "deploy", "finalize"].indexOf(phase));
  if (ok) return { states: STAGES.map(() => "done"), current: STAGES.length - 1, queued: false };
  const states = STAGES.map((_, i): StageState => {
    if (i < idx) return "done";
    if (i === idx) return failed ? "failed" : stopped ? "stopped" : running ? "active" : "pending";
    return "pending";
  });
  return { states, current: idx, queued };
}

const BAR_TOP = 24;
const READY = 66;

const PLAIN = { Queued: "Queue", Building: "Build", Deploying: "Deploy", Finalizing: "Finalize" };
const NAME: Partial<Record<StageState, Record<string, string>>> = {
  done: PLAIN,
  pending: PLAIN,
  failed: { Building: "Build failed", Deploying: "Deploy failed", Finalizing: "Finalize failed" },
  stopped: { Queued: "Stopped", Building: "Stopped", Deploying: "Stopped", Finalizing: "Stopped" },
};

export function StageTrack({
  dep,
  marks,
  lines,
  typical,
  at,
  onScrub,
  onStageSelect,
}: {
  dep: Deployment;
  /** Step-marker timestamps parsed from the log stream; null until the
   *  log has loaded (so "no prepare marker" can mean "still queued"). */
  marks: Marks | null;
  /** The build log; the arrow keys go from line to line. */
  lines: string[];
  /** What this usually takes, in ms; null when there is too little history. */
  typical: number | null;
  /** The moment the log is showing; null is the latest. */
  at: number | null;
  onScrub: (t: number | null) => void;
  /** Called when the user clicks a reached stage to inspect its logs. */
  onStageSelect: (stageKey: Stage["key"]) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const press = useRef<{ x: number; drag: boolean } | null>(null);
  const { states } = stageState(dep, marks);
  const running = isRunning(dep.status, dep.conclusion);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const spans = useMemo(() => (marks ? stageSpans(dep, marks, now) : null), [dep, marks, now]);
  const small = width < 520;
  const height = small ? 88 : 74;
  const track = Math.max(0, width - READY);
  const segs = spans ? layoutStages(spans, track, { min: small ? 56 : 84, running, typical }) : null;
  const t0 = spans ? spans[0].start : 0;
  const t1 = spans ? spans[spans.length - 1].end : 0;
  const stops = useMemo(
    () => [...new Set(lines.filter((l) => logStream(l) !== "step").map((l) => Date.parse(logTime(l))))].filter((t) => t > 0).sort((a, b) => a - b),
    [lines],
  );
  const value = Math.min(t1, Math.max(t0, at ?? t1));
  const hx = segs ? timeToX(segs, value) : 0;
  const hEnd = segs ? timeToX(segs, t1) : 0;

  /** The last few pixels are the end itself, so the mark can go home. */
  const goTo = (clientX: number) => {
    if (!segs) return;
    const x = clientX - (ref.current?.getBoundingClientRect().left ?? 0);
    onScrub(x > hEnd - 8 ? null : Math.max(t0, xToTime(segs, x)));
  };
  function onKeyDown(e: React.KeyboardEvent) {
    const go = (t: number | undefined) => {
      e.preventDefault();
      e.stopPropagation();
      onScrub(t === undefined || t >= t1 ? null : Math.max(t0, t));
    };
    const page = (t1 - t0) / 10;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") go(stops.filter((t) => t < value - 1).pop() ?? t0);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") go(stops.find((t) => t > value + 1));
    else if (e.key === "PageDown") go(value - page);
    else if (e.key === "PageUp") go(value + page);
    else if (e.key === "Home") go(t0);
    else if (e.key === "End" || (e.key === "Escape" && at !== null)) go(undefined);
  }

  return (
    <div
      ref={ref}
      className={cn("relative select-none", segs && "cursor-ew-resize touch-pan-y")}
      style={{ height }}
      onPointerDown={(e) => {
        if (e.button === 0 && segs) press.current = { x: e.clientX, drag: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p) return;
        if (!p.drag && Math.abs(e.clientX - p.x) > 4) {
          p.drag = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (p.drag) goTo(e.clientX);
      }}
      onPointerUp={(e) => {
        const p = press.current;
        press.current = null;
        // SAFETY: pointer targets inside this element are elements.
        if (p && !p.drag && !(e.target as Element).closest("button")) goTo(e.clientX);
      }}
      onPointerCancel={() => (press.current = null)}
    >
      <ol aria-label={`Deployment stages: ${STAGES.map((s, i) => `${s.label} ${states[i]}`).join(", ")}`}>
        {STAGES.map((s, i) => {
          const st = states[i];
          if (s.key === "live") {
            return (
              <li key={s.key} className="absolute right-0 text-right" style={{ top: BAR_TOP - 5, width: READY - 8 }}>
                <button
                  type="button"
                  disabled={st === "pending"}
                  onClick={() => onStageSelect(s.key)}
                  className="inline-flex h-[22px] items-center gap-1.5 text-[13px] font-medium enabled:hover:underline disabled:cursor-default disabled:font-normal disabled:text-faint"
                >
                  <span className="sr-only">{stageLogPrefix("Ready")}</span>
                  {st === "done" && <Lamp tone="go" size={14} />}
                  Ready
                </button>
              </li>
            );
          }
          const seg = segs?.[i];
          const x = seg?.x ?? (track / 4) * i;
          const w = Math.max(0, (seg?.w ?? track / 4) - 4);
          // How much of it is before the moment being looked at.
          const shown = !seg || seg.start === null ? (st === "pending" ? 0 : 1) : at === null ? seg.done : Math.min(1, Math.max(0, (hx - seg.x) / seg.w));
          const took = seg?.start != null && spans ? clock((Math.min(seg.end!, t1) - seg.start) / 1000) : null;
          const visibleLabel = small && st === "failed" ? "Failed" : NAME[st]?.[s.label] ?? s.label;
          return (
            <li key={s.key} className="absolute" style={{ left: x, top: 0, width: w }}>
              <button
                type="button"
                disabled={st === "pending"}
                onClick={() => onStageSelect(s.key)}
                aria-current={st === "active" ? "step" : undefined}
                className="group/stage flex w-full flex-col text-left disabled:cursor-default"
                style={{ height, paddingTop: BAR_TOP }}
              >
                <span className="sr-only">{stageLogPrefix(s.label)}</span>
                <span className={cn("lean relative block h-3 shrink-0", st === "active" ? "bg-brand/25" : "bg-foreground/18")}>
                  {st === "active" && at === null && <span className="centerline absolute inset-0" />}
                  <span
                    className={cn(
                      "lean absolute inset-y-0 left-0",
                      st === "failed" ? "bg-stop" : st === "stopped" ? "bg-lamp-off" : "bg-foreground",
                      st === "active" && shown >= 1 && at === null && "hidden",
                    )}
                    style={{ width: `${shown * 100}%` }}
                  />
                </span>
                <span
                  className={cn(
                    "mt-2 flex gap-x-1.5 whitespace-nowrap text-[13px] leading-4 group-enabled/stage:group-hover/stage:underline",
                    small && "flex-col text-[12.5px]",
                    st === "pending" ? "text-faint" : "font-medium",
                    st === "active" && "text-brand-ink",
                    st === "failed" && "text-stop",
                  )}
                >
                  {visibleLabel}
                  {took && <span className="font-normal text-muted-foreground tabular">{took}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {segs && (
        <>
          <span
            role="slider"
            tabIndex={0}
            aria-label="Point in the run"
            aria-valuemin={0}
            aria-valuemax={Math.round((t1 - t0) / 1000)}
            aria-valuenow={Math.round((value - t0) / 1000)}
            aria-valuetext={at === null ? (running ? "Now" : "The end") : `${((at - t0) / 1000).toFixed(1)} seconds`}
            onKeyDown={onKeyDown}
            className="absolute z-10 h-8 w-5 -translate-x-1/2 rounded-chip"
            style={{ left: hx, top: BAR_TOP - 10 }}
          >
            <svg viewBox="0 0 20 32" className="h-full w-full" aria-hidden>
              <path d="M14.8 2 5.2 30" stroke="var(--rw-surface)" strokeWidth="8" />
              <path d="M14.8 2 5.2 30" stroke="var(--rw-intent)" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </span>
          {at !== null && (
            <span
              className="pointer-events-none absolute top-0 -translate-x-1/2 text-[12.5px] font-medium leading-4 text-brand-ink tabular"
              style={{ left: Math.min(Math.max(hx + 6, 16), width - 24) }}
              aria-hidden
            >
              {((at - t0) / 1000).toFixed(1)}s
            </span>
          )}
        </>
      )}
    </div>
  );
}
