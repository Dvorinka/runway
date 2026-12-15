// Where an in-flight deployment is in the pipeline: four segments,
// done ones solid, the current one orange with a travelling sweep.
import { cn } from "@/lib/utils";

const STAGES = ["Queued", "Building", "Deploying", "Finalizing"] as const;

export function stageIndex(status: string): number {
  if (status === "prepare") return 1;
  if (status === "deploy") return 2;
  if (status === "finalize") return 3;
  return 0;
}

export function StageBar({ status, className, onAsphalt }: { status: string; className?: string; onAsphalt?: boolean }) {
  const at = stageIndex(status);
  return (
    <div
      role="progressbar"
      aria-label={`${STAGES[at]}, step ${at + 1} of ${STAGES.length}`}
      aria-valuemin={1}
      aria-valuemax={STAGES.length}
      aria-valuenow={at + 1}
      className={cn("grid grid-cols-4 gap-[3px]", className)}
    >
      {STAGES.map((s, i) => (
        <span
          key={s}
          className={cn(
            "h-[5px] rounded-full",
            i < at && (onAsphalt ? "bg-white/55" : "bg-foreground/55"),
            i === at && "sweep bg-brand",
            i > at && (onAsphalt ? "bg-white/10" : "bg-foreground/10"),
          )}
        />
      ))}
    </div>
  );
}

export function stageLabel(status: string) {
  return STAGES[stageIndex(status)];
}
