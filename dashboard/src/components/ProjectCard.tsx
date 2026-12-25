import type { Deployment, Project } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { Avatar, StatusLabel } from "@/components/ui";
import { RunwayCover } from "@/components/viz/RunwayCover";
import { firstLine, timeAgo } from "@/lib/utils";
import { GitBranch, Upload } from "@/components/icons-extra";
import { Link } from "react-router-dom";

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0];
  }
}

/** A project as a card: its runway on top, who it is and what last
 *  landed underneath. The whole card links to the project. */
export function ProjectCard({ p, deps }: { p: Project; deps: Deployment[] }) {
  const latest = deps[0] ?? p.latest_deployment ?? null;
  const url = p.primary_url ?? p.url;
  const href = url ? (url.startsWith("http") ? url : `https://${url}`) : null;
  const strip = deps.length ? deps : latest ? [latest] : [];
  return (
    <div
      className="group surface surface-lift relative flex h-full flex-col overflow-hidden rounded-panel"
      data-testid="project-card"
      onPointerEnter={() => prefetchRoute(`/projects/${p.id}`)}
    >
      <RunwayCover id={p.id} deployments={strip} preset={p.preset} className="h-[92px] w-full" />
      <div className="flex flex-1 flex-col px-4 pb-4">
        <div className="-mt-5 flex items-end justify-between gap-3">
          <Avatar
            kind="project"
            id={p.id}
            name={p.name}
            hasAvatar={p.has_avatar}
            className="relative h-10 w-10 rounded-[10px] text-[15px] ring-[3px] ring-card"
          />
          {latest && <StatusLabel d={latest} className="mb-0.5 shrink-0 text-[12.5px]" />}
        </div>
        <Link
          to={`/projects/${p.id}`}
          className="mt-2.5 block truncate text-[15.5px] font-semibold tracking-[-0.01em] after:absolute after:inset-0 after:rounded-panel"
        >
          {p.name}
        </Link>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 block truncate font-mono text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {hostOf(href)}
          </a>
        ) : (
          <span className="text-[12px] text-faint">No URL yet</span>
        )}
        <div className="mt-3.5 flex-1 rounded-[9px] bg-foreground/[0.035] px-3 py-2.5">
          {latest ? (
            <>
              <p className="truncate text-[13px]">
                {firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}
              </p>
              <p className="mt-1 flex items-center gap-2 text-[11.5px] text-muted-foreground">
                {p.repo_provider === "upload" ? <Upload className="h-3 w-3" /> : <GitBranch className="h-3 w-3" />}
                <span className="truncate font-mono">{latest.branch}</span>
                <span className="font-mono text-faint">{latest.commit_sha.slice(0, 7)}</span>
                <span className="ml-auto shrink-0">{timeAgo(latest.created_at)}</span>
              </p>
            </>
          ) : (
            <p className="py-2 text-[13px] text-faint">No deployments yet</p>
          )}
        </div>
      </div>
    </div>
  );
}
