// The deployment lifecycle on the mark's own runway, laid on its side:
// it widens toward Ready. The centreline fills in dash by dash as each
// stage finishes. prepare → deploy → finalize → completed.
import type { Deployment } from "@/lib/api";
import { cn, cssVars } from "@/lib/utils";
import { isRunning } from "@/components/ui";
import { useEffect, useState } from "react";

const W = 1000;
const H = 112;
const CY = H / 2;

export interface Stage {
  key: "queued" | "prepare" | "deploy" | "finalize" | "live";
  label: string;
  at: number;
}

// Five even columns, so labels line up with their lamps at any width.
export const STAGES: Stage[] = [
  { key: "queued", label: "Queued", at: 0.1 },
  { key: "prepare", label: "Building", at: 0.3 },
  { key: "deploy", label: "Deploying", at: 0.5 },
  { key: "finalize", label: "Finalizing", at: 0.7 },
  { key: "live", label: "Ready", at: 0.9 },
];

const radius = (f: number) => 5 + 21 * f;

// Four dashes per leg, longer and thicker toward the near end.
const LEGS = STAGES.slice(0, -1).map((s, i) => {
  const from = s.at * W + radius(s.at) + 8;
  const to = STAGES[i + 1].at * W - radius(STAGES[i + 1].at) - 8;
  const pitch = (to - from) / 4;
  return Array.from({ length: 4 }, (_, k) => {
    const x = from + pitch * (k + 0.19);
    return { x, w: pitch * 0.62, h: 2 + 7 * (x / W) };
  });
});

type StageState = "done" | "active" | "failed" | "stopped" | "pending";

/** Where a deployment is on the route, from evidence on the row. */
export function flightState(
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
  // until then a `prepare` row is still waiting at the gate.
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

export function FlightPath({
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
  onStageSelect?: (stageKey: Stage["key"]) => void;
  className?: string;
}) {
  const { states, current, queued } = flightState(dep, marks);
  const running = isRunning(dep.status, dep.conclusion);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  const durations = stageDurations(dep, marks ?? {}, now);
  const ok = dep.conclusion === "succeeded";
  const failed = states.includes("failed");

  const label = (i: number) => {
    const s = STAGES[i];
    const st = states[i];
    const clickable = !!onStageSelect && st !== "pending";
    const title = (
      <div
        className={cn(
          "truncate py-0.5 font-medium",
          (st === "pending" || st === "stopped") && "text-muted-foreground",
          st === "done" && "text-foreground",
          st === "active" && (queued ? "text-taxi" : "text-brand-ink"),
          st === "failed" && "text-stop",
        )}
      >
        {s.key === "live" && !ok && failed ? "Not ready" : s.label}
      </div>
    );
    return (
      <>
        {clickable ? (
          <button
            type="button"
            onClick={() => onStageSelect(s.key)}
            aria-label={`Show ${s.label} logs`}
            aria-current={st === "active" ? "step" : undefined}
            className="group/stage block w-full cursor-pointer rounded-chip px-1 transition-colors hover:bg-foreground/[0.06]"
          >
            {title}
          </button>
        ) : (
          title
        )}
        <div className="font-mono text-[11px] text-muted-foreground">
          {durations[i] ?? (st === "pending" ? "" : "\u00a0")}
          {st === "active" && durations[i] ? " live" : ""}
        </div>
      </>
    );
  };

  const lampFill = (i: number) => {
    const st = states[i];
    if (st === "failed") return "var(--rw-stop)";
    if (st === "active") return queued ? "var(--rw-taxi)" : "var(--rw-intent)";
    if (st === "done") return i === STAGES.length - 1 ? "var(--rw-go)" : "var(--rw-ink)";
    return "var(--rw-lamp-off)";
  };

  return (
    <div className={cn("relative", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-[64px] w-full sm:h-[112px]"
        aria-hidden
      >
        <path d={`M0 ${CY - 8}L${W} ${CY - 50}V${CY + 50}L0 ${CY + 8}Z`} fill="var(--rw-raised)" />
        {LEGS.map((dashes, leg) => {
          const passed = ok || leg < current;
          const moving = states[leg] === "active";
          return (
            <g key={leg} className={moving ? "rabbit-dashes" : undefined} fill={passed ? "var(--rw-ink)" : moving ? lampFill(leg) : "var(--rw-lamp-off)"}>
              {dashes.map((d, k) => (
                <rect key={k} x={d.x} y={CY - d.h / 2} width={d.w} height={d.h} rx={1} style={cssVars({ "--i": k })} />
              ))}
            </g>
          );
        })}
      </svg>
      {/* Lamps are HTML so they stay round when the runway stretches. */}
      {STAGES.map((s, i) => {
        const clickable = !!onStageSelect && states[i] !== "pending";
        return (
          <span
            key={s.key}
            aria-hidden
            onClick={clickable ? () => onStageSelect(s.key) : undefined}
            className={cn(
              "stage-lamp absolute top-[32px] -translate-x-1/2 -translate-y-1/2 rounded-full sm:top-[56px]",
              clickable && "cursor-pointer",
              states[i] === "active" && "beacon",
            )}
            style={{ left: `${s.at * 100}%`, background: lampFill(i), ...cssVars({ "--r": `${radius(s.at)}px` }) }}
          />
        );
      })}
      <ol
        className="mt-3 grid grid-cols-5 gap-0.5 text-center text-[10.5px] sm:text-[12.5px]"
        aria-label={`Deployment stages: ${STAGES.map((s, i) => `${s.label} ${states[i]}`).join(", ")}`}
      >
        {STAGES.map((s, i) => (
          <li key={s.key} className="min-w-0">
            {label(i)}
          </li>
        ))}
      </ol>
    </div>
  );
}
