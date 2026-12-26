import type { Deployment } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { ApproachLights } from "@/components/brand";
import { Avatar, EnvChip, StatusLabel, TimeAgo, isRunning } from "@/components/ui";
import { cn, duration, elapsed, firstLine } from "@/lib/utils";
import { GitBranch, GitCommitHorizontal } from "@/components/icons-extra";
import { Link } from "react-router-dom";

/** Rows live in a DeploymentList: one panel, hairline dividers. */
export function DeploymentList({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "surface divide-y divide-border overflow-hidden rounded-panel",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function DeploymentRow({ d, showProject }: { d: Deployment; showProject?: boolean }) {
  const running = isRunning(d.status, d.conclusion);
  const msg = firstLine(d.commit_meta?.message);
  const took = duration(d.created_at, d.concluded_at);
  return (
    <Link
      to={`/deployments/${d.id}`}
      onPointerEnter={() => prefetchRoute(`/deployments/${d.id}`)}
      onFocus={() => prefetchRoute(`/deployments/${d.id}`)}
      className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-foreground/[0.03] sm:grid-cols-[132px_minmax(0,1fr)_auto_auto]"
    >
      <div className="order-2 flex items-center gap-2 sm:order-none">
        <StatusLabel d={d} />
        {running && <ApproachLights count={4} size={4} className="hidden sm:inline-flex" />}
      </div>
      <div className="order-1 min-w-0 sm:order-none">
        <div className="flex min-w-0 items-center gap-2 text-[13.5px]">
          {showProject && d.project_name && (
            <>
              <Avatar kind="project" id={d.project_id} name={d.project_name} className="h-[18px] w-[18px] rounded-[5px] text-[9px]" />
              <span className="shrink-0 font-semibold text-foreground">{d.project_name}</span>
            </>
          )}
          <span className={cn("truncate", showProject ? "text-muted-foreground" : "text-foreground")}>
            {msg || "No commit message"}
          </span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-3 font-mono text-[11.5px] text-muted-foreground">
          <span className="inline-flex shrink-0 items-center gap-1">
            <GitCommitHorizontal className="h-3 w-3" />
            {d.commit_sha.slice(0, 7)}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="h-3 w-3 shrink-0" />
            <span className="truncate">{d.branch}</span>
          </span>
          {d.commit_meta?.author && (
            <span className="hidden truncate font-sans text-[12px] md:inline">{d.commit_meta.author}</span>
          )}
        </div>
      </div>
      <EnvChip env={d.environment_id} className="order-3 hidden sm:inline-flex" />
      <div className="order-4 col-start-2 row-span-2 row-start-1 text-right text-[12px] text-muted-foreground sm:col-start-auto sm:row-span-1 sm:row-start-auto sm:w-[84px]">
        <TimeAgo at={d.created_at} />
        <div className="font-mono text-[11px] text-faint">
          {running ? <span className="text-brand-ink">{elapsed(d.created_at)}</span> : took}
        </div>
      </div>
    </Link>
  );
}
