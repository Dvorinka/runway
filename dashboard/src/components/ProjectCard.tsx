import type { Deployment, Project } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { Avatar, StatusLabel } from "@/components/ui";
import { HistoryBars } from "@/components/viz/HistoryBars";
import { firstLine, timeAgo } from "@/lib/utils";
import { Link } from "react-router-dom";

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0];
  }
}

/** A project as a card: who it is, what last shipped, how the last
 *  twenty deployments went. The whole card links to the project. */
export function ProjectCard({ p, deps }: { p: Project; deps: Deployment[] }) {
  const latest = deps[0] ?? p.latest_deployment ?? null;
  const url = p.primary_url ?? p.url;
  const href = url ? (url.startsWith("http") ? url : `https://${url}`) : null;
  return (
    <div
      className="surface surface-lift relative flex h-full flex-col rounded-panel p-4"
      data-testid="project-card"
      onPointerEnter={() => prefetchRoute(`/projects/${p.id}`)}
    >
      <div className="flex items-start gap-3">
        <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-9 w-9 text-[14px]" />
        <div className="min-w-0 flex-1">
          <Link
            to={`/projects/${p.id}`}
            className="block truncate text-[14.5px] font-semibold leading-5 after:absolute after:inset-0 after:rounded-panel"
          >
            {p.name}
          </Link>
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="relative z-10 block truncate text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {hostOf(href)}
            </a>
          ) : (
            <span className="text-[13px] text-faint">No URL yet</span>
          )}
        </div>
        {latest && <StatusLabel d={latest} className="shrink-0" />}
      </div>
      <div className="mt-4 min-h-[42px] flex-1">
        {latest ? (
          <>
            <p className="truncate text-[13.5px]">{firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}</p>
            <p className="truncate text-[13px] text-muted-foreground">
              {timeAgo(latest.created_at)} on {latest.branch}
            </p>
          </>
        ) : (
          <p className="text-[13px] text-faint">No deployments yet</p>
        )}
      </div>
      <HistoryBars deployments={deps.length ? deps : latest ? [latest] : []} slots={28} className="mt-4" />
    </div>
  );
}
