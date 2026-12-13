// A project's cover: its own runway seen from above at night, painted
// in the project's livery. The edge lights are its recent deployments,
// oldest at the threshold, newest at the far end. The taxiway is the
// logo's curve; its junction burns orange while a deployment is rolling.
import type { Deployment } from "@/lib/api";
import { deployTone, isRunning } from "@/components/ui";
import type { Tone } from "@/components/brand";
import { livery } from "@/lib/livery";
import { cn, cssVars } from "@/lib/utils";
import { useId } from "react";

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
}: {
  id: string;
  /** Newest first, as the API returns them. */
  deployments: Deployment[];
  className?: string;
  /** Drop the designator for small sizes. */
  compact?: boolean;
  /** Banner proportions: a longer runway with more lights. */
  wide?: boolean;
}) {
  const W = wide ? 1100 : 320;
  const SLOTS = wide ? 30 : 12;
  const X0 = 78;
  const X1 = W - 12;
  const J = Math.round(W * 0.67);
  const uid = useId().replace(/:/g, "");
  const l = livery(id);
  const recent = deployments.slice(0, SLOTS).reverse();
  const lights: Tone[] = [
    ...Array.from({ length: SLOTS - recent.length }, () => "off" as Tone),
    ...recent.map((d) => deployTone(d)),
  ];
  const rolling = deployments.some((d) => isRunning(d.status, d.conclusion));
  const step = (X1 - X0) / (SLOTS - 1);
  return (
    <svg
      viewBox={`0 0 ${W} 132`}
      preserveAspectRatio="xMidYMid slice"
      className={cn("block bg-[#0b0f15]", className)}
      aria-hidden
    >
      <defs>
        <radialGradient id={`g${uid}`} cx="0.82" cy="0.05" r="0.95">
          <stop offset="0" stopColor={l.to} stopOpacity="0.55" />
          <stop offset="0.45" stopColor={l.from} stopOpacity="0.22" />
          <stop offset="1" stopColor={l.from} stopOpacity="0" />
        </radialGradient>
        <pattern id={`p${uid}`} width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.7" fill="#fff" fillOpacity="0.07" />
        </pattern>
      </defs>
      <rect width={W} height="132" fill={`url(#p${uid})`} />
      <rect width={W} height="132" fill={`url(#g${uid})`} />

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

      {/* Runway. */}
      <rect x="-4" y="54" width={W + 8} height="40" fill="#1b222c" />
      <rect x="-4" y="54" width={W + 8} height="40" fill={l.from} fillOpacity="0.06" />
      <line x1="10" x2={W} y1="56.5" y2="56.5" stroke="#e9edf2" strokeOpacity="0.45" strokeWidth="1" />
      <line x1="10" x2={W} y1="91.5" y2="91.5" stroke="#e9edf2" strokeOpacity="0.45" strokeWidth="1" />
      {/* Threshold piano keys. */}
      {Array.from({ length: 6 }, (_, i) => (
        <rect key={i} x="14" y={60 + i * 5.4} width="20" height="2.6" rx="0.4" fill="#e9edf2" fillOpacity="0.7" />
      ))}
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
        return (
          <g key={i}>
            {[54, 94].map((y) => (
              <g key={y}>
                {lit && <circle cx={x} cy={y} r="5" fill={LIGHT[t]} fillOpacity="0.22" />}
                <circle cx={x} cy={y} r={lit ? 2 : 1.6} fill={LIGHT[t]} />
              </g>
            ))}
          </g>
        );
      })}

      {/* The junction: the orange dot of the mark, lit while rolling. */}
      <circle cx={J} cy="92" r="9" fill={rolling ? "#ff4d00" : l.to} fillOpacity={rolling ? 0.3 : 0.18} className={rolling ? "beacon" : undefined} />
      <circle cx={J} cy="92" r="4.2" fill={rolling ? "#ff4d00" : l.to} stroke="#0b0f15" strokeWidth="1.5" />
    </svg>
  );
}
