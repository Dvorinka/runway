import type { Deployment, Project } from "@/lib/api";
import { prefetchRoute } from "@/lib/prefetch";
import { deployTone, displayStatus, isRunning } from "@/components/ui";
import { Lamp } from "@/components/brand";
import { RunwaySplit } from "@/components/RunwaySplit";
import { SiteThumb } from "@/components/SiteThumb";
import { STAGES, stageIndex } from "@/components/viz/StageBar";
import { clock, typicalMs } from "@/lib/run";
import { usePhone } from "@/lib/useWidth";
import { ArrowUpRight } from "@/components/icons";
import { cn, elapsed, envName, duration, firstLine, timeAgo } from "@/lib/utils";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

export function hostOf(url: string) {
  return url.replace(/^https?:\/\//, "").split("/")[0];
}

const isProd = (d: Deployment) => d.environment_id === "prod" || d.environment_id === "production";

/** Re-render each second, for an elapsed time. */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

// Shows on hover and on focus; on a phone the address is already a link.
const CHIP =
  "absolute bottom-3 right-3 z-10 inline-flex h-8 items-center gap-1.5 rounded-control bg-canvas px-3 text-[13.5px] font-medium text-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/card:opacity-100 max-sm:hidden";

/** A project: what last happened to it, and the site it serves. The whole
 *  card opens the project. `lead` is the wide one at the top. */
export function ProjectCard({ p, deps, lead }: { p: Project; deps: Deployment[]; lead?: boolean }) {
  const latest = deps[0] ?? p.latest_deployment ?? null;
  const running = !!latest && isRunning(latest.status, latest.conclusion);
  useTick(running);
  const release = deps.find((d) => isProd(d) && d.conclusion === "succeeded");
  const url = p.primary_url ?? p.url;
  const typical = running && latest ? typicalMs(deps, latest) : null;
  const phone = usePhone();
  const height = lead ? (phone ? 204 : 262) : 158;
  return (
    <RunwaySplit
      data-testid="project-card"
      onPointerEnter={() => prefetchRoute(`/projects/${p.id}`)}
      className="surface-lift group/card"
      height={height}
      pic={lead ? "53%" : "54%"}
      gap={lead && !phone ? 20 : 9}
      live={running}
      picture={
        <>
          <SiteThumb deploymentId={release?.id} primary preset={p.preset} pageWidth={phone ? 720 : 1280} label={url ? hostOf(url) : p.name} pad={height * 0.3424 * 0.75} />
          {url && (
            <a
              href={url.startsWith("http") ? url : `https://${url}`}
              target="_blank"
              rel="noreferrer"
              className={CHIP}
            >
              Visit <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          )}
        </>
      }
      words={
        <div className={cn("flex h-full flex-col", lead ? "p-5 sm:p-7" : "py-4 pl-5")}>
          <div className={cn("flex min-w-0 items-center", lead ? "gap-3" : "gap-2")}>
            <Link
              to={`/projects/${p.id}`}
              className={cn(
                "page-title min-w-0 truncate after:absolute after:-inset-x-[200%] after:inset-y-0",
                lead ? "text-[24px] leading-tight sm:text-[30px]" : "text-[18px] leading-6",
              )}
            >
              {p.name}
            </Link>
            {latest && (
              <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-[14px] font-medium", running ? "text-brand-ink" : "text-muted-foreground")}>
                <Lamp tone={deployTone(latest)} size={lead ? 17 : 14} label={displayStatus(latest).label} />
                {lead && <span className="max-sm:sr-only">{displayStatus(latest).label}</span>}
              </span>
            )}
          </div>
          {url ? (
            <a
              href={url.startsWith("http") ? url : `https://${url}`}
              target="_blank"
              rel="noreferrer"
              className="relative z-10 mt-0.5 max-w-full self-start truncate text-[13.5px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
            >
              {hostOf(url)}
            </a>
          ) : (
            <span className="mt-0.5 truncate text-[13.5px] text-muted-foreground">{p.repo_full_name}</span>
          )}
          <div className="mt-auto min-w-0">
            {latest ? (
              <>
                <Link
                  to={`/deployments/${latest.id}`}
                  onPointerEnter={() => prefetchRoute(`/deployments/${latest.id}`)}
                  className={cn("relative z-10 block truncate font-medium underline-offset-2 hover:underline", lead ? "text-[16.5px]" : "text-[14px]")}
                >
                  {firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}
                </Link>
                <p className="truncate text-[13.5px] text-muted-foreground tabular">
                  {running
                    ? `${elapsed(latest.created_at)} on ${latest.branch}${typical ? `, usually ${clock(typical / 1000)}` : ""}`
                    : `${timeAgo(latest.created_at)} on ${latest.branch}`}
                </p>
                {lead && running && <Stages status={latest.status} />}
              </>
            ) : (
              <p className="text-[13.5px] text-muted-foreground">No deployments yet</p>
            )}
          </div>
        </div>
      }
    />
  );
}

function Stages({ status }: { status: string }) {
  const at = stageIndex(status);
  return (
    <ol className="mt-4 grid max-w-[430px] grid-cols-4 gap-[3px] pr-4 text-[13px] max-sm:hidden">
      {STAGES.map((s, i) => (
        <li key={s} aria-current={i === at ? "step" : undefined} className={cn("min-w-0", i > at && "text-faint")}>
          <span className={cn("lean mb-1.5 block h-2.5", i < at ? "bg-foreground" : i === at ? "centerline bg-brand/25" : "bg-foreground/15")} />
          {s}
        </li>
      ))}
    </ol>
  );
}

/** The newest deployment of an environment failed: its error stands where
 *  the picture of the site would be. */
export function FailedCard({ d }: { d: Deployment }) {
  const err = typeof d.error === "string" ? d.error : d.error?.message;
  const s = displayStatus(d);
  const took = duration(d.created_at, d.concluded_at);
  return (
    <RunwaySplit
      onPointerEnter={() => prefetchRoute(`/deployments/${d.id}`)}
      className="surface-lift group/card"
      height={158}
      pic="54%"
      picture={
        <div className="h-full bg-(--rw-stop-field)">
          <p className="ml-[52px] line-clamp-5 pr-4 pt-4 font-mono text-[12.5px] leading-[1.7] text-stop [overflow-wrap:anywhere]">
            {err || `${s.label}. Open the log to see why.`}
          </p>
          <span className={CHIP} aria-hidden>
            Open the log
          </span>
        </div>
      }
      words={
        <div className="flex h-full flex-col py-4 pl-5">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              to={`/deployments/${d.id}`}
              className="page-title min-w-0 truncate text-[18px] leading-6 after:absolute after:-inset-x-[200%] after:inset-y-0"
            >
              {d.project_name}
            </Link>
            <Lamp tone={deployTone(d)} label={s.label} />
          </div>
          <span className="mt-0.5 truncate text-[13.5px] text-stop">
            {envName(d.environment_id)} {s.label.toLowerCase()}
            {took && s.variant === "destructive" ? ` after ${took}` : ""}
          </span>
          <span className="mt-auto block truncate text-[14px] font-medium">{firstLine(d.commit_meta?.message) || d.commit_sha.slice(0, 7)}</span>
          <span className="truncate text-[13.5px] text-muted-foreground">
            {timeAgo(d.created_at)} on {d.branch}
          </span>
        </div>
      }
    />
  );
}
