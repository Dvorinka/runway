// A project's recent deployments as edge lights on a short strip of
// asphalt, oldest left, newest at the threshold. Reads like a runway at
// night: a row of green means it keeps landing.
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
      className={cn(
        "asphalt relative flex h-[18px] items-center justify-between gap-1 overflow-hidden rounded-[5px] px-2",
        className,
      )}
    >
      <span aria-hidden className="centerline pointer-events-none absolute inset-x-2 top-1/2 h-px -translate-y-1/2" />
      {Array.from({ length: empty }, (_, i) => (
        <Lamp key={`e${i}`} tone="off" size={5} className="relative opacity-60" />
      ))}
      {recent.map((d) => (
        <span key={d.id} className="relative" title={`${displayStatus(d).label} ${d.commit_sha.slice(0, 7)} ${timeAgo(d.created_at)}`}>
          <Lamp tone={deployTone(d)} size={6} pulse={isRunning(d.status, d.conclusion)} />
        </span>
      ))}
    </div>
  );
}
