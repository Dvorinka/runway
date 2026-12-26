// A project's recent deployments, oldest left. Height is how long the
// build took, colour is how it ended; a failure also carries a dot.
// Each bar opens its deployment.
import type { Deployment } from "@/lib/api";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { cn, duration, timeAgo } from "@/lib/utils";
import { Link } from "react-router-dom";

const seconds = (d: Deployment) =>
  ((d.concluded_at ? new Date(d.concluded_at).getTime() : Date.now()) - new Date(d.created_at).getTime()) / 1000;

export function HistoryBars({
  deployments,
  slots = 20,
  className,
}: {
  /** Newest first, as the API returns them. */
  deployments: Deployment[];
  slots?: number;
  className?: string;
}) {
  const recent = deployments.slice(0, slots).reverse();
  // Scale to the 90th percentile, so one stuck build does not flatten the rest.
  const sorted = recent.map(seconds).sort((a, b) => a - b);
  const peak = Math.max(1, sorted[Math.floor((sorted.length - 1) * 0.9)] ?? 1);
  const ok = recent.filter((d) => d.conclusion === "succeeded").length;
  const summary = recent.length ? `Last ${recent.length} deployments: ${ok} ready` : "No deployments yet";
  return (
    <div role="group" aria-label={summary} className={cn("relative z-10 flex h-8 items-end", className)}>
      {Array.from({ length: Math.max(0, slots - recent.length) }, (_, i) => (
        <span key={i} className="min-w-0 flex-1 px-px" aria-hidden>
          <span className="block h-[2px] bg-border" />
        </span>
      ))}
      {recent.map((d) => {
        const running = isRunning(d.status, d.conclusion);
        const tone = deployTone(d);
        const label = [displayStatus(d).label, duration(d.created_at, d.concluded_at), timeAgo(d.created_at)].filter(Boolean).join(", ");
        return (
          <Link
            key={d.id}
            to={`/deployments/${d.id}`}
            title={label}
            aria-label={label}
            // The row already links to the newest deployment; bars are for the pointer.
            tabIndex={-1}
            className="group/bar flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-[2px] px-px"
          >
            {tone === "stop" && <span className="h-[3px] w-[3px] shrink-0 rounded-full bg-stop" />}
            <span
              className={cn(
                "w-full max-w-[7px] rounded-[1px] transition-colors group-hover/bar:bg-foreground",
                running ? "bg-brand" : tone === "stop" ? "bg-stop" : tone === "hold" ? "bg-hold" : "bg-data-soft",
              )}
              style={{ height: `${Math.round(20 + 64 * Math.min(1, seconds(d) / peak))}%` }}
            />
          </Link>
        );
      })}
    </div>
  );
}
