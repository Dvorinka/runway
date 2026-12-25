import type { Deployment } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { Avatar, EnvChip, StatusLabel, TimeAgo, isRunning } from "@/components/ui";
import { cn, duration, elapsed, firstLine } from "@/lib/utils";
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
  const msg = firstLine(d.commit_meta?.message) || "No commit message";
  return (
    <Link
      to={`/deployments/${d.id}`}
      onPointerEnter={() => prefetchRoute(`/deployments/${d.id}`)}
      onFocus={() => prefetchRoute(`/deployments/${d.id}`)}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 px-4 py-3 transition-colors hover:bg-foreground/[0.025] sm:grid-cols-[104px_minmax(0,1fr)_96px_104px]"
    >
      <StatusLabel d={d} className="order-2 sm:order-none" />
      <div className="order-1 min-w-0 sm:order-none">
        <p className="flex min-w-0 items-center gap-2 text-[14px]">
          {showProject && d.project_name && (
            <>
              <Avatar kind="project" id={d.project_id} name={d.project_name} className="h-5 w-5 text-[10px]" />
              <span className="shrink-0 font-medium">{d.project_name}</span>
            </>
          )}
          <span className={cn("truncate", showProject ? "text-muted-foreground" : "font-medium")}>{msg}</span>
        </p>
        <p className={cn("mt-0.5 flex min-w-0 gap-2.5 text-[12.5px] text-muted-foreground", showProject && "sm:pl-7")}>
          <span className="shrink-0 font-mono text-[12px]">{d.commit_sha.slice(0, 7)}</span>
          <span className="truncate">{d.branch}</span>
          {d.commit_meta?.author && <span className="hidden truncate md:inline">{d.commit_meta.author}</span>}
        </p>
      </div>
      <EnvChip env={d.environment_id} className="order-3 hidden justify-self-start sm:inline-flex" />
      <div className="order-4 col-start-2 row-start-2 text-right text-[13px] text-muted-foreground sm:col-start-auto sm:row-start-auto">
        <TimeAgo at={d.created_at} className="block" />
        <span className="hidden text-[12.5px] tabular text-faint sm:block">
          {running ? elapsed(d.created_at) : duration(d.created_at, d.concluded_at)}
        </span>
      </div>
    </Link>
  );
}
