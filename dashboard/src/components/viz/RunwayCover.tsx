// A project's cover: its runway on a field of its own colour, widening
// toward now. The centreline is its history. An empty slot is a dash, a
// deployment is a lamp, and the newest is the largest and the nearest.
import type { Deployment } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { Lamp, TONE_VAR } from "@/components/brand";
import { livery } from "@/lib/livery";
import { cn, firstLine, timeAgo } from "@/lib/utils";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

const H = 116;
const CY = H / 2;

export function RunwayCover({
  id,
  deployments,
  className,
  wide,
  interactive,
}: {
  id: string;
  /** Newest first, as the API returns them. */
  deployments: Deployment[];
  className?: string;
  /** Banner proportions: a longer runway with more lamps. */
  wide?: boolean;
  /** Make each lamp hoverable and clickable to open that deployment. */
  interactive?: boolean;
}) {
  const nav = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ dep: Deployment; leftPct: number } | null>(null);
  const W = wide ? 1100 : 360;
  const SLOTS = wide ? 24 : 9;
  const X0 = wide ? 40 : 28;
  const X1 = W - (wide ? 44 : 34);
  const step = (X1 - X0) / (SLOTS - 1);
  const recent = deployments.slice(0, SLOTS).reverse();
  const slots: (Deployment | null)[] = [
    ...Array.from({ length: SLOTS - recent.length }, () => null),
    ...recent,
  ];
  // 0 at the far end, 1 at the near end.
  const near = (x: number) => x / W;

  const showTip = (dep: Deployment, el: Element) => {
    const box = boxRef.current?.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const raw = box && box.width > 0 ? ((rect.left + rect.width / 2 - box.left) / box.width) * 100 : 50;
    setHover({ dep, leftPct: Math.max(12, Math.min(88, raw)) });
    prefetchRoute(`/deployments/${dep.id}`);
  };

  return (
    <div
      ref={boxRef}
      className={cn("asphalt relative", !interactive && "overflow-hidden", className)}
      style={{ background: livery(id).field }}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMaxYMid slice"
        className={cn("block h-full w-full overflow-hidden", interactive && "rounded-t-panel")}
        aria-hidden={!interactive || undefined}
      >
        <path d={`M0 ${CY - 6}L${W} ${CY - 42}V${CY + 42}L0 ${CY + 6}Z`} fill="var(--rw-asphalt)" />
        {slots.map((d, i) => {
          const x = X0 + i * step;
          const k = near(x);
          if (!d) {
            const w = step * 0.42;
            const h = 1.2 + 3.6 * k;
            return <rect key={i} x={x - w / 2} y={CY - h / 2} width={w} height={h} rx="0.6" fill="#fff" fillOpacity="0.26" />;
          }
          const r = 3 + 6 * k;
          const running = isRunning(d.status, d.conclusion);
          return (
            <g key={d.id}>
              <circle
                cx={x}
                cy={CY}
                r={hover?.dep.id === d.id ? r + 2.5 : r}
                fill={TONE_VAR[deployTone(d)]}
                className={running ? "beacon" : undefined}
              />
              {interactive && (
                <rect
                  x={x - step / 2}
                  y={CY - 30}
                  width={step}
                  height={60}
                  rx={6}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-label={`${displayStatus(d).label} ${d.commit_sha.slice(0, 7)}, ${timeAgo(d.created_at)}`}
                  className="cursor-pointer outline-none focus-visible:stroke-white focus-visible:stroke-2"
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
      </svg>

      {interactive && hover && (
        <div
          role="tooltip"
          className="pop-in pointer-events-none absolute top-[calc(100%+6px)] z-30 w-60 -translate-x-1/2 rounded-card bg-card p-2.5 text-left text-foreground shadow-float"
          style={{ left: `${hover.leftPct}%` }}
        >
          <div className="flex items-center gap-2 text-[12.5px] font-medium">
            <Lamp tone={deployTone(hover.dep)} size={7} pulse={isRunning(hover.dep.status, hover.dep.conclusion)} />
            <span>{displayStatus(hover.dep).label}</span>
            <span className="ml-auto font-mono text-[11px] text-muted-foreground">{hover.dep.commit_sha.slice(0, 7)}</span>
          </div>
          {firstLine(hover.dep.commit_meta?.message) && (
            <p className="mt-1 line-clamp-2 text-[12px] text-muted-foreground">{firstLine(hover.dep.commit_meta?.message)}</p>
          )}
          <p className="mt-1.5 font-mono text-[11px] text-faint">
            {hover.dep.branch} {timeAgo(hover.dep.created_at)}
          </p>
        </div>
      )}
    </div>
  );
}
