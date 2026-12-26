// The deployment lifecycle as five segments. A finished one is ink, the
// running one is moving orange dashes, a failed one is red, and the last
// turns green. prepare, deploy, finalize, completed.
import type { Deployment } from "@/lib/api";
import { cn } from "@/lib/utils";
import { isRunning } from "@/components/ui";
import { useEffect, useState } from "react";

export interface Stage {
  key: "queued" | "prepare" | "deploy" | "finalize" | "live";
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
  marks?: Partial<Record<string, string>> | null,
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

const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) return null;
  if (s < 1) return "<1s";
  const h = Math.floor(s / 3600);
  if (h) return `${h}h ${Math.floor((s % 3600) / 60)}m`;
  const m = Math.floor(s / 60);
  return m ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};

/** Seconds spent in each stage, from step-marker timestamps in the log. */
function stageDurations(
  dep: Deployment,
  marks: Partial<Record<string, string>>,
  now: number,
): (string | null)[] {
  const t = (iso?: string | null) => (iso ? new Date(iso).getTime() : NaN);
  const starts = [
    t(dep.created_at),
    t(marks.prepare),
    t(marks.deploy),
    t(marks.finalize),
    t(marks.live ?? dep.concluded_at ?? null),
  ];
  const end = dep.concluded_at ? t(dep.concluded_at) : now;
  return STAGES.map((s, i) => {
    if (s.key === "live") return null;
    const a = starts[i];
    if (isNaN(a)) return null;
    const next = starts.slice(i + 1).find((v) => !isNaN(v));
    const b = next ?? end;
    if (next === undefined && !isRunning(dep.status, dep.conclusion) && !dep.concluded_at) return null;
    return fmt((b - a) / 1000);
  });
}

export function StageTrack({
  dep,
  marks,
  onStageSelect,
  className,
}: {
  dep: Deployment;
  /** Step-marker timestamps parsed from the log stream; null until the
   *  log has loaded (so "no prepare marker" can mean "still queued"). */
  marks?: Partial<Record<string, string>> | null;
  /** Called when the user clicks a reached stage to inspect its logs. */
  onStageSelect: (stageKey: Stage["key"]) => void;
  className?: string;
}) {
  const { states } = stageState(dep, marks);
  const running = isRunning(dep.status, dep.conclusion);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  const durations = stageDurations(dep, marks ?? {}, now);
  const failed = states.includes("failed");

  return (
    <ol
      className={cn("grid grid-cols-5 gap-1.5", className)}
      aria-label={`Deployment stages: ${STAGES.map((s, i) => `${s.label} ${states[i]}`).join(", ")}`}
    >
      {STAGES.map((s, i) => {
        const st = states[i];
        const last = i === STAGES.length - 1;
        return (
          <li key={s.key} className="min-w-0">
            <button
              type="button"
              disabled={st === "pending"}
              onClick={() => onStageSelect(s.key)}
              aria-label={`Show ${s.label} logs`}
              aria-current={st === "active" ? "step" : undefined}
              className="group/stage block w-full rounded-[4px] text-left disabled:cursor-default"
            >
              <span
                className={cn(
                  "block h-1 rounded-full transition-opacity group-enabled/stage:group-hover/stage:opacity-65",
                  st === "done" && (last ? "bg-go" : "bg-foreground/80"),
                  st === "active" && "centerline",
                  st === "failed" && "bg-stop",
                  (st === "pending" || st === "stopped") && "bg-foreground/10",
                )}
              />
              <span className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[11px] leading-5 sm:text-[13px]">
                <span
                  className={cn(
                    "truncate font-medium",
                    (st === "pending" || st === "stopped") && "text-faint",
                    st === "active" && "text-brand-ink",
                    st === "failed" && "text-stop",
                  )}
                >
                  {last && failed ? "Not ready" : s.label}
                </span>
                <span className="text-[11px] text-muted-foreground tabular sm:text-[12.5px]">{durations[i]}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
