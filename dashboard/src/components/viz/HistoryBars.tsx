// A project's recent deployments, oldest left. Height is how long the
// build took, colour is how it ended. Success stays grey, so a failure
// is the only thing that stands out.
import type { Deployment } from "@/lib/api";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { cn, duration, timeAgo } from "@/lib/utils";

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
    <div role="img" aria-label={summary} className={cn("flex h-6 items-end gap-[3px]", className)}>
      {Array.from({ length: Math.max(0, slots - recent.length) }, (_, i) => (
        <span key={i} className="h-[3px] min-w-0 flex-1 rounded-[1.5px] bg-foreground/8" />
      ))}
      {recent.map((d) => {
        const running = isRunning(d.status, d.conclusion);
        const tone = deployTone(d);
        return (
          <span
            key={d.id}
            title={[displayStatus(d).label, duration(d.created_at, d.concluded_at), timeAgo(d.created_at)].filter(Boolean).join(", ")}
            className={cn(
              "min-w-0 flex-1 rounded-[1.5px]",
              running ? "beacon bg-brand" : tone === "stop" ? "bg-stop" : tone === "hold" ? "bg-hold" : "bg-foreground/20",
            )}
            style={{ height: `${Math.round(24 + 76 * Math.min(1, seconds(d) / peak))}%` }}
          />
        );
      })}
    </div>
  );
}
