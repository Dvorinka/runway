// Stacked bars per time bucket: how many deployments, and how they
// ended. Ready at the base, failed above, the rest on top; 2px gaps
// between segments, a tooltip per bar.
import { cn } from "@/lib/utils";
import { useState } from "react";

export interface Bucket {
  label: string;
  ready: number;
  failed: number;
  other: number;
}

const SEGMENTS = [
  ["ready", "Ready", "bg-go"],
  ["failed", "Failed", "bg-stop"],
  ["other", "Other", "bg-faint"],
] as const;

export function MiniBars({
  buckets,
  height = 40,
  className,
  label,
}: {
  buckets: Bucket[];
  height?: number;
  className?: string;
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...buckets.map((b) => b.ready + b.failed + b.other));
  const h = hover !== null ? buckets[hover] : null;
  const at = hover !== null ? ((hover + 0.5) / buckets.length) * 100 : 0;
  return (
    <div className={cn("relative", className)} style={{ height }} role="img" aria-label={label} onPointerLeave={() => setHover(null)}>
      <div className="flex h-full items-end gap-[2px]">
        {buckets.map((b, i) => {
          const total = b.ready + b.failed + b.other;
          return (
            <div
              key={i}
              className="flex h-full min-w-0 flex-1 cursor-default flex-col justify-end"
              onPointerEnter={() => setHover(i)}
            >
              {total === 0 ? (
                <span className="h-[2px] rounded-full bg-foreground/10" />
              ) : (
                <span
                  className={cn("flex flex-col-reverse gap-[2px] transition-opacity", hover !== null && hover !== i && "opacity-45")}
                  style={{ height: `${Math.max(8, (total / max) * 100)}%` }}
                >
                  {SEGMENTS.map(([k, , bg]) =>
                    b[k] ? (
                      <span key={k} className={cn("min-h-[2px] rounded-[2px]", bg)} style={{ flexGrow: b[k] }} />
                    ) : null,
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {h && (
        <div
          className={cn(
            "pointer-events-none absolute bottom-full z-20 mb-1.5 whitespace-nowrap rounded-[6px] bg-primary px-2 py-1.5 text-[11.5px] text-primary-foreground shadow-float",
            at > 70 ? "-translate-x-full" : at < 30 ? "" : "-translate-x-1/2",
          )}
          style={{ left: `${at}%` }}
        >
          <div className="mb-0.5 opacity-70">{h.label}</div>
          {SEGMENTS.map(([k, name]) => (
            <div key={k} className="flex justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <i className={cn("h-2 w-2 rounded-[2px]", SEGMENTS.find((x) => x[0] === k)?.[2])} />
                {name}
              </span>
              <span className="font-semibold tabular">{h[k]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
