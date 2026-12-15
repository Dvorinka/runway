// Small area chart for headline figures: 2px line, soft fill, and a
// crosshair with the bucket's value on hover. Width follows the parent.
import { cn } from "@/lib/utils";
import { useId, useRef, useState } from "react";

export interface Point {
  label: string;
  value: number | null;
}

export function Sparkline({
  points,
  color = "var(--rw-ink)",
  format = (v) => String(v),
  height = 44,
  className,
  label,
}: {
  points: Point[];
  color?: string;
  format?: (v: number) => string;
  height?: number;
  className?: string;
  label: string;
}) {
  const gid = useId().replace(/:/g, "");
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  // Empty buckets are gaps in the data, not zeros: the line runs between
  // the buckets that have a value.
  const known = points.flatMap((p, i) => (p.value === null ? [] : [{ i, v: p.value }]));
  const max = Math.max(1, ...known.map((k) => k.v));
  const x = (i: number) => (n <= 1 ? 50 : (i / (n - 1)) * 100);
  const y = (v: number) => 96 - (v / max) * 84;
  const line = known.map((k, j) => `${j ? "L" : "M"}${x(k.i)} ${y(k.v)}`).join(" ");
  const area = known.length ? `${line} L${x(known[known.length - 1].i)} 100 L${x(known[0].i)} 100 Z` : "";

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const h = hover !== null ? points[hover] : null;

  return (
    <div
      ref={ref}
      className={cn("relative touch-none select-none", className)}
      style={{ height }}
      onPointerMove={onMove}
      onPointerLeave={() => setHover(null)}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <linearGradient id={`a${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.22" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#a${gid})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1="0"
            y2="100"
            stroke="var(--rw-rule-strong)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {h && hover !== null && (
        <>
          {h.value !== null && (
          <span
            className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card"
            style={{ left: `${x(hover)}%`, top: `${y(h.value)}%`, background: color }}
          />
          )}
          <div
            className={cn(
              "pointer-events-none absolute bottom-full z-20 mb-1.5 whitespace-nowrap rounded-[6px] bg-primary px-2 py-1 text-[11.5px] text-primary-foreground shadow-float",
              x(hover) > 70 ? "-translate-x-full" : x(hover) < 30 ? "" : "-translate-x-1/2",
            )}
            style={{ left: `${x(hover)}%` }}
          >
            <span className="font-semibold tabular">{h.value === null ? "–" : format(h.value)}</span>
            <span className="ml-1.5 opacity-70">{h.label}</span>
          </div>
        </>
      )}
    </div>
  );
}
