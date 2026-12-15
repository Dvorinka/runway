// A project's cover: its own runway seen from above at night, painted
// in the project's livery. The edge lights are its recent deployments,
// oldest at the threshold, newest at the far end. The taxiway is the
// logo's curve; its junction burns orange while a deployment is rolling.
import type { Deployment } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { Lamp, type Tone } from "@/components/brand";
import { livery } from "@/lib/livery";
import { cn, cssVars, firstLine, timeAgo } from "@/lib/utils";
import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

const LIGHT: Record<Tone, string> = {
  go: "#3ddc8b",
  stop: "#ff5c63",
  hold: "#f7b53a",
  taxi: "#5b95ff",
  intent: "#ff4d00",
  off: "#3a4555",
};

export function RunwayCover({
  id,
  deployments,
  className,
  compact,
  wide,
  preset,
  interactive,
}: {
  id: string;
  /** Newest first, as the API returns them. */
  deployments: Deployment[];
  className?: string;
  /** Drop the designator and telemetry stamp for small sizes. */
  compact?: boolean;
  /** Banner proportions: a longer runway with more lights. */
  wide?: boolean;
  /** Optional framework/preset name shown on the telemetry stamp. */
  preset?: string | null;
  /** Make each populated edge light hoverable and clickable to open that deployment. */
  interactive?: boolean;
}) {
  const nav = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ dep: Deployment; leftPct: number } | null>(null);
  const W = wide ? 1100 : 320;
  const SLOTS = wide ? 30 : 12;
  const X0 = 78;
  const X1 = W - 12;
  const J = Math.round(W * 0.67);
  const uid = useId().replace(/:/g, "");
  const l = livery(id);
  const recent = deployments.slice(0, SLOTS).reverse();
  const pad = Math.max(0, SLOTS - recent.length);
  const slotDeps: (Deployment | null)[] = [
    ...Array.from({ length: pad }, () => null),
    ...recent,
  ];
  const lights: Tone[] = slotDeps.map((d) => (d ? deployTone(d) : "off"));
  const rolling = deployments.some((d) => isRunning(d.status, d.conclusion));
  const step = (X1 - X0) / (SLOTS - 1);

  const showTip = (dep: Deployment, el: Element) => {
    const box = boxRef.current?.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const raw = box && box.width > 0 ? ((rect.left + rect.width / 2 - box.left) / box.width) * 100 : 50;
    const leftPct = Math.max(12, Math.min(88, raw));
    setHover({ dep, leftPct });
    prefetchRoute(`/deployments/${dep.id}`);
  };

  return (
    <div ref={boxRef} className={cn("relative bg-[#0b0f15]", !interactive && "overflow-hidden", className)}>
      <svg
        viewBox={`0 0 ${W} 132`}
        preserveAspectRatio="xMidYMid slice"
        className={cn("block h-full w-full overflow-hidden", interactive && "rounded-t-panel")}
        aria-hidden={!interactive || undefined}
      >
        <defs>
          <radialGradient id={`g${uid}`} cx="0.82" cy="0.05" r="0.95">
            <stop offset="0" stopColor={l.to} stopOpacity="0.55" />
            <stop offset="0.45" stopColor={l.from} stopOpacity="0.22" />
            <stop offset="1" stopColor={l.from} stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`s${uid}`} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor={rolling ? "#ff4d00" : l.to} stopOpacity={rolling ? "0.35" : "0.18"} />
            <stop offset="1" stopColor={l.to} stopOpacity="0" />
          </radialGradient>
          <pattern id={`p${uid}`} width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.7" fill="#fff" fillOpacity="0.07" />
          </pattern>
        </defs>
        <rect width={W} height="132" fill={`url(#p${uid})`} />
        <rect width={W} height="132" fill={`url(#g${uid})`} />
        <circle cx={J} cy="92" r="72" fill={`url(#s${uid})`} />

        {/* Taxiway: the mark's curve, merging into the runway. */}
        <path d={`M${J - 96} 140 C ${J - 74} 118, ${J - 46} 100, ${J} 92`} fill="none" stroke="#1b222c" strokeWidth="13" strokeLinecap="round" />
        <path
          d={`M${J - 96} 140 C ${J - 74} 118, ${J - 46} 100, ${J} 92`}
          fill="none"
          stroke={l.to}
          strokeOpacity="0.85"
          strokeWidth="1.4"
          strokeDasharray="5 5"
        />
        {/* Hold-short bars before the runway merge. */}
        <line x1={J - 27} y1="95" x2={J - 20} y2="105" stroke="#e8b931" strokeOpacity="0.55" strokeWidth="1.5" />
        <line x1={J - 23} y1="93" x2={J - 16} y2="103" stroke="#e8b931" strokeOpacity="0.55" strokeWidth="1.5" />

        {/* Runway. */}
        <rect x="-4" y="54" width={W + 8} height="40" fill="#1b222c" />
        <rect x="-4" y="54" width={W + 8} height="40" fill={l.from} fillOpacity="0.06" />
        <line x1="10" x2={W} y1="56.5" y2="56.5" stroke="#e9edf2" strokeOpacity="0.45" strokeWidth="1" />
        <line x1="10" x2={W} y1="91.5" y2="91.5" stroke="#e9edf2" strokeOpacity="0.45" strokeWidth="1" />
        {/* Threshold piano keys. */}
        {Array.from({ length: 6 }, (_, i) => (
          <rect key={i} x="14" y={60 + i * 5.4} width="20" height="2.6" rx="0.4" fill="#e9edf2" fillOpacity="0.7" />
        ))}
        {/* Touchdown zone aiming bars. */}
        <rect x="86" y="61" width="16" height="4" rx="0.6" fill="#e9edf2" fillOpacity="0.42" />
        <rect x="86" y="83" width="16" height="4" rx="0.6" fill="#e9edf2" fillOpacity="0.42" />
        {!compact && (
          <text
            x="0"
            y="0"
            transform="translate(54 74) rotate(90)"
            textAnchor="middle"
            dominantBaseline="central"
            fill="#e9edf2"
            fillOpacity="0.82"
            fontSize="17"
            fontWeight="760"
            style={{ fontStretch: "75%", letterSpacing: "0.04em" }}
          >
            {l.designator}
          </text>
        )}
        <line x1="76" x2={W} y1="74" y2="74" stroke="#e9edf2" strokeOpacity="0.5" strokeWidth="1.4" strokeDasharray="11 8" />

        {/* Approach lights before the threshold: they run on hover. */}
        <g className="cover-rabbit">
          {[0, 1, 2].map((i) => (
            <circle key={i} cx={-2 + i * 5} cy="74" r="1.4" fill="#fff3cf" style={cssVars({ "--i": i })} />
          ))}
        </g>

        {/* Edge lights: one pair per recent deployment. */}
        {lights.map((t, i) => {
          const x = X0 + i * step;
          const lit = t !== "off";
          const d = slotDeps[i];
          const active = hover?.dep.id === d?.id;
          return (
            <g key={i}>
              {[54, 94].map((y) => (
                <g key={y}>
                  {lit && <circle cx={x} cy={y} r={active ? 8 : 5} fill={LIGHT[t]} fillOpacity={active ? 0.36 : 0.22} />}
                  <circle cx={x} cy={y} r={active ? 3 : lit ? 2 : 1.6} fill={LIGHT[t]} />
                </g>
              ))}
              {interactive && d && (
                <rect
                  x={x - step * 0.45}
                  y={42}
                  width={Math.max(14, step * 0.9)}
                  height={64}
                  rx={6}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-label={`${displayStatus(d).label} ${d.commit_sha.slice(0, 7)}, ${timeAgo(d.created_at)}`}
                  className="cursor-pointer outline-none"
                  onMouseEnter={(e) => showTip(d, e.currentTarget)}
                  onFocus={(e) => showTip(d, e.currentTarget)}
                  onMouseLeave={() => setHover((h) => (h?.dep.id === d.id ? null : h))}
                  onBlur={() => setHover((h) => (h?.dep.id === d.id ? null : h))}
                  onClick={() => nav(`/deployments/${d.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      nav(`/deployments/${d.id}`);
                    }
                  }}
                />
              )}
            </g>
          );
        })}

        {/* The junction: the orange dot of the mark, lit while rolling. */}
        <circle cx={J} cy="92" r="9" fill={rolling ? "#ff4d00" : l.to} fillOpacity={rolling ? 0.3 : 0.18} className={rolling ? "beacon" : undefined} />
        <circle cx={J} cy="92" r="4.2" fill={rolling ? "#ff4d00" : l.to} stroke="#0b0f15" strokeWidth="1.5" />
      </svg>

      {!compact && (
        <div className="pointer-events-none absolute right-2.5 top-2 flex items-center gap-1.5 rounded-[5px] bg-[#0b0f15]/75 px-2 py-0.5 font-mono text-[10.5px] text-[#c9d1dc] ring-1 ring-white/10 backdrop-blur-sm">
          <span>RWY {l.designator}</span>
          {preset && <span className="text-[#8b96a7]">{preset}</span>}
        </div>
      )}

      {interactive && hover && (
        <div
          role="tooltip"
          className="asphalt pop-in pointer-events-none absolute top-[calc(100%+6px)] z-30 w-60 -translate-x-1/2 rounded-card border border-white/10 p-2.5 text-left shadow-float"
          style={{ left: `${hover.leftPct}%` }}
        >
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-white">
            <Lamp tone={deployTone(hover.dep)} size={7} pulse={isRunning(hover.dep.status, hover.dep.conclusion)} />
            <span>{displayStatus(hover.dep).label}</span>
            <span className="ml-auto font-mono text-[11px] text-[#8b96a7]">
              {hover.dep.commit_sha.slice(0, 7)}
            </span>
          </div>
          {firstLine(hover.dep.commit_meta?.message) && (
            <p className="mt-1 line-clamp-2 text-[12px] text-[#b5bfcc]">
              {firstLine(hover.dep.commit_meta?.message)}
            </p>
          )}
          <p className="mt-1.5 font-mono text-[11px] text-[#8b96a7]">
            {hover.dep.branch} {timeAgo(hover.dep.created_at)}
          </p>
        </div>
      )}
    </div>
  );
}
