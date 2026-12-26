// The deployment lifecycle drawn on the logo's geometry: a taxiway
// curving into the runway, the orange dot where they merge, the climb
// out at the far end. prepare → deploy → finalize → completed.
import type { Deployment } from "@/lib/api";
import { cn } from "@/lib/utils";
import { isRunning } from "@/components/ui";
import { useEffect, useMemo, useState } from "react";

const W = 1000;
const H = 168;

type Pt = { x: number; y: number };

// Taxi: cubic from the gate to the merge point M; runway: straight line
// through M climbing at ~10° (the mark, rotated toward horizontal).
const S: Pt = { x: 30, y: 146 };
const M: Pt = { x: 392, y: 104 };
const DIR: Pt = { x: 0.9925, y: -0.1219 };
const C1: Pt = { x: 196, y: 150 };
const C2: Pt = { x: M.x - 84 * DIR.x, y: M.y - 84 * DIR.y };
const A: Pt = { x: M.x - 116 * DIR.x, y: M.y - 116 * DIR.y };
const B: Pt = { x: M.x + 572 * DIR.x, y: M.y + 572 * DIR.y };

function bezier(t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * S.x + 3 * u * u * t * C1.x + 3 * u * t * t * C2.x + t * t * t * M.x,
    y: u * u * u * S.y + 3 * u * u * t * C1.y + 3 * u * t * t * C2.y + t * t * t * M.y,
  };
}

// Sampled route with cumulative length, so stage positions and partial
// strokes are true arc-length fractions.
const ROUTE: (Pt & { len: number })[] = (() => {
  const pts: Pt[] = [];
  for (let i = 0; i <= 80; i++) pts.push(bezier(i / 80));
  for (let i = 1; i <= 20; i++)
    pts.push({ x: M.x + (B.x - M.x) * (i / 20), y: M.y + (B.y - M.y) * (i / 20) });
  let len = 0;
  return pts.map((p, i) => {
    if (i > 0) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
    return { ...p, len };
  });
})();
const TOTAL = ROUTE[ROUTE.length - 1].len;
const MERGE = ROUTE[80].len / TOTAL;

function at(f: number): Pt {
  const target = Math.max(0, Math.min(1, f)) * TOTAL;
  for (let i = 1; i < ROUTE.length; i++) {
    const a = ROUTE[i - 1];
    const b = ROUTE[i];
    if (b.len >= target) {
      const k = b.len === a.len ? 0 : (target - a.len) / (b.len - a.len);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
  }
  return B;
}

function segment(from: number, to: number): string {
  if (to <= from) return "";
  const a = from * TOTAL;
  const b = to * TOTAL;
  const start = at(from);
  const mid = ROUTE.filter((p) => p.len > a && p.len < b);
  const end = at(to);
  return [start, ...mid, end].map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
}

const RUNWAY_D = `M${A.x.toFixed(1)} ${A.y.toFixed(1)} L${B.x.toFixed(1)} ${B.y.toFixed(1)}`;

export interface Stage {
  key: "queued" | "prepare" | "deploy" | "finalize" | "live";
  label: string;
  at: number;
}

// Queued at the gate, Building along the taxiway, Deploying from the
// merge (the mark's dot), Finalizing on the roll, Ready at lift-off.
export const STAGES: Stage[] = [
  { key: "queued", label: "Queued", at: 0 },
  { key: "prepare", label: "Building", at: MERGE * 0.42 },
  { key: "deploy", label: "Deploying", at: MERGE },
  { key: "finalize", label: "Finalizing", at: MERGE + (1 - MERGE) * 0.55 },
  { key: "live", label: "Ready", at: 1 },
];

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
  const motion = queued ? "var(--rw-taxi)" : "var(--rw-intent)";
  const ok = dep.conclusion === "succeeded";
  const failed = states.includes("failed");
  const active = states[current] === "active";

  const paths = useMemo(() => {
    const litTo = ok ? 1 : STAGES[current].at;
    const legFrom = STAGES[current].at;
    const legTo = STAGES[Math.min(current + 1, STAGES.length - 1)].at;
    return {
      lit: segment(0, litTo),
      leg: !ok && current < STAGES.length - 1 ? segment(legFrom, legTo) : "",
    };
  }, [ok, current]);

  const dot = ok ? at(1) : at(STAGES[current].at);

  const label = (i: number) => {
    const s = STAGES[i];
    const st = states[i];
    const clickable = !!onStageSelect && st !== "pending";
    const title = (
      <div
        className={cn(
          "truncate font-medium",
          st === "pending" && "text-[#8b96a7]",
          st === "done" && "text-[#e7ebf0]",
          st === "active" && (queued ? "text-[#5b95ff]" : "text-[#ff7a3d]"),
          st === "failed" && "text-[#ff5c63]",
          st === "stopped" && "text-[#8b96a7]",
          clickable && "transition-colors group-hover/stage:text-white",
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
            className="group/stage block w-full cursor-pointer rounded-[4px] px-1 py-0.5 transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff7a3d]"
          >
            {title}
          </button>
        ) : (
          title
        )}
        <div className="font-mono text-[11px] text-[#8b96a7]">
          {durations[i] ?? (st === "pending" ? "" : "\u00a0")}
          {st === "active" && durations[i] ? " live" : ""}
        </div>
      </>
    );
  };

  // Runway edge lights: warm white pairs every ~44 units past the merge.
  const edges = Array.from({ length: 13 }, (_, i) => {
    const d = 40 + i * 44;
    return { x: M.x + d * DIR.x, y: M.y + d * DIR.y };
  });
  const nx = -DIR.y;
  const ny = DIR.x;
  const settled = ok ? "var(--rw-go)" : failed ? "var(--rw-stop)" : active ? motion : "#5b6779";

  return (
    <div className={cn("relative", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label={`Deployment route: ${STAGES.map((s, i) => `${s.label} ${states[i]}`).join(", ")}`}
      >
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Runway: painted edges, then asphalt, then the centerline. */}
          <path d={RUNWAY_D} stroke="#e9edf2" strokeOpacity={0.3} strokeWidth={30} strokeLinecap="butt" />
          <path d={RUNWAY_D} stroke="#1b222c" strokeWidth={27} strokeLinecap="butt" />
          <path
            d={`M${(M.x + 30 * DIR.x).toFixed(1)} ${(M.y + 30 * DIR.y).toFixed(1)} L${(B.x - 26 * DIR.x).toFixed(1)} ${(B.y - 26 * DIR.y).toFixed(1)}`}
            stroke="#e9edf2"
            strokeOpacity={0.45}
            strokeWidth={2}
            strokeDasharray="18 14"
            strokeLinecap="butt"
          />
          {/* Threshold piano keys where the runway begins. */}
          {[-10, -6, -2, 2, 6, 10].map((k) => (
            <path
              key={k}
              d={`M${(A.x + 4 * DIR.x + k * -DIR.y).toFixed(1)} ${(A.y + 4 * DIR.y + k * DIR.x).toFixed(1)} L${(A.x + 22 * DIR.x + k * -DIR.y).toFixed(1)} ${(A.y + 22 * DIR.y + k * DIR.x).toFixed(1)}`}
              stroke="#e9edf2"
              strokeOpacity={0.6}
              strokeWidth={2}
              strokeLinecap="butt"
            />
          ))}
          {/* Touchdown aiming bars. */}
          {[-8, 8].map((k) => (
            <path
              key={`td${k}`}
              d={`M${(M.x + 68 * DIR.x + k * -DIR.y).toFixed(1)} ${(M.y + 68 * DIR.y + k * DIR.x).toFixed(1)} L${(M.x + 92 * DIR.x + k * -DIR.y).toFixed(1)} ${(M.y + 92 * DIR.y + k * DIR.x).toFixed(1)}`}
              stroke="#e9edf2"
              strokeOpacity={0.38}
              strokeWidth={3}
              strokeLinecap="butt"
            />
          ))}
          {/* Taxiway with its yellow centerline. */}
          <path d={segment(0, MERGE)} stroke="#1b222c" strokeWidth={16} />
          <path d={segment(0, MERGE)} stroke="#e8b931" strokeOpacity={0.35} strokeWidth={1.6} strokeDasharray="7 7" />
          {/* Cleared so far: the route lights up. */}
          {paths.lit && <path d={paths.lit} stroke={ok ? "var(--rw-go)" : "#e9edf2"} strokeOpacity={ok ? 0.85 : 0.7} strokeWidth={3} />}
          {paths.leg && (
            <path
              d={paths.leg}
              stroke={failed ? "var(--rw-stop)" : active ? motion : "#5b6779"}
              strokeWidth={failed ? 4 : 3}
              strokeDasharray={failed ? undefined : "10 9"}
              className={active ? "taxi-dash" : undefined}
            />
          )}
        </g>
        {edges.map((p, i) => (
          <g key={i} fill="#ffe7b0">
            <circle cx={p.x + nx * 18} cy={p.y + ny * 18} r={1.8} opacity={0.75} />
            <circle cx={p.x - nx * 18} cy={p.y - ny * 18} r={1.8} opacity={0.75} />
          </g>
        ))}
        {STAGES.map((s, i) => {
          const p = at(s.at);
          const st = states[i];
          if (i === current && !ok) return null;
          if (s.key === "live" && ok) return null;
          const lit = st === "done";
          const clickable = !!onStageSelect && st !== "pending";
          return (
            <g
              key={s.key}
              transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
              className={clickable ? "cursor-pointer" : undefined}
              onClick={clickable ? () => onStageSelect(s.key) : undefined}
            >
              {clickable && <circle r={13} fill="transparent" />}
              {lit && <circle r={9} fill="var(--rw-go)" opacity={0.18} />}
              <circle r={lit ? 4.5 : 4} fill={lit ? "var(--rw-go)" : "#0b0f15"} stroke={lit ? "#0b0f15" : "#5b6779"} strokeWidth={2} />
            </g>
          );
        })}
        {/* The dot: orange while in motion (the mark), a light once it's
            settled — green airborne, red stopped short. */}
        <g transform={`translate(${dot.x.toFixed(1)} ${dot.y.toFixed(1)})`}>
          {(ok || failed || active) && (
            <circle r={24} fill={settled} opacity={0.18} className={active ? "beacon" : undefined} />
          )}
          <circle r={11} fill={settled} stroke="#0b0f15" strokeWidth={3.5} />
          <circle r={3.5} fill="#fff" opacity={0.9} />
        </g>
      </svg>
      {/* Labels sit under their stage on wide screens; on phones the
          stages crowd together, so they fall into five even columns. */}
      <ol className="relative mt-3 hidden h-10 text-[12px] sm:block" aria-label="Deployment stages">
        {STAGES.map((s, i) => {
          const left = (at(s.at).x / W) * 100;
          const edge = i === 0 ? "left" : i === STAGES.length - 1 ? "right" : "center";
          return (
            <li
              key={s.key}
              className={cn(
                "absolute top-0 whitespace-nowrap",
                edge === "center" && "-translate-x-1/2 text-center",
                edge === "right" && "-translate-x-full text-right",
              )}
              style={{ left: `${left}%` }}
            >
              {label(i)}
            </li>
          );
        })}
      </ol>
      <ol className="mt-3 grid grid-cols-5 gap-0.5 text-center text-[10.5px] sm:hidden" aria-label="Deployment stages">
        {STAGES.map((s, i) => (
          <li key={s.key} className="min-w-0">
            {label(i)}
          </li>
        ))}
      </ol>
    </div>
  );
}
