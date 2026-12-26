// Where an in-flight deployment is in the pipeline: four segments. Done
// ones are ink, the running one is moving orange dashes.
import { cn } from "@/lib/utils";

export const STAGES = ["Queued", "Building", "Deploying", "Finalizing"] as const;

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
      className={cn("grid grid-cols-4 items-center gap-[3px]", className)}
    >
      {STAGES.map((s, i) => (
        <span
          key={s}
          className={cn("lean h-[5px]", i < at ? "bg-foreground/70" : i === at ? "centerline bg-brand/25" : "bg-foreground/12")}
        />
      ))}
    </div>
  );
}

export function stageLabel(status: string) {
  return STAGES[stageIndex(status)];
}
