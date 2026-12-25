// Where an in-flight deployment is in the pipeline: four centreline
// dashes, each thicker than the last. Done ones are solid, the current
// one is orange and blinks.
import { cn } from "@/lib/utils";

const STAGES = ["Queued", "Building", "Deploying", "Finalizing"] as const;

export function stageIndex(status: string): number {
  if (status === "prepare") return 1;
  if (status === "deploy") return 2;
  if (status === "finalize") return 3;
  return 0;
}

export function StageBar({ status, className }: { status: string; className?: string }) {
  const at = stageIndex(status);
  return (
    <div
      role="progressbar"
      aria-label={`${STAGES[at]}, step ${at + 1} of ${STAGES.length}`}
      aria-valuemin={1}
      aria-valuemax={STAGES.length}
      aria-valuenow={at + 1}
      className={cn("grid grid-cols-4 items-center gap-1", className)}
    >
      {STAGES.map((s, i) => (
        <span
          key={s}
          style={{ height: 3 + i }}
          className={cn(
            "rounded-[1.5px]",
            i < at && "bg-foreground/60",
            i === at && "beacon bg-brand",
            i > at && "bg-foreground/12",
          )}
        />
      ))}
    </div>
  );
}

export function stageLabel(status: string) {
  return STAGES[stageIndex(status)];
}
