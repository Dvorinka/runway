// A project's recent deployments on a short centreline, oldest left,
// newest right. An empty slot is a dash; a deployment is a lamp.
import type { Deployment } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { cn, timeAgo } from "@/lib/utils";

export function RunwayStrip({
  deployments,
  slots = 12,
  className,
}: {
  /** Newest first, as the API returns them. */
  deployments: Deployment[];
  slots?: number;
  className?: string;
}) {
  const recent = deployments.slice(0, slots).reverse();
  const empty = Math.max(0, slots - recent.length);
  const ok = recent.filter((d) => d.conclusion === "succeeded").length;
  const summary = recent.length
    ? `Last ${recent.length} deployments: ${ok} ready`
    : "No deployments yet";
  return (
    <div
      role="img"
      aria-label={summary}
      title={summary}
      className={cn("flex h-[18px] items-center justify-between gap-1", className)}
    >
      {Array.from({ length: empty }, (_, i) => (
        <span key={`e${i}`} aria-hidden className="h-[2px] w-[7px] rounded-[1px] bg-foreground/15" />
      ))}
      {recent.map((d) => (
        <span key={d.id} className="flex" title={`${displayStatus(d).label} ${d.commit_sha.slice(0, 7)} ${timeAgo(d.created_at)}`}>
          <Lamp tone={deployTone(d)} size={7} pulse={isRunning(d.status, d.conclusion)} />
        </span>
      ))}
    </div>
  );
}
