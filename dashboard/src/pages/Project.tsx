import { api } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { prefetchProjectTab } from "@/lib/prefetch";
import { RunwayCover } from "@/components/viz/RunwayCover";
import { Avatar, Button, CopyButton, EmptyState, Skeleton, StatusLabel } from "@/components/ui";
import { Overview } from "@/pages/project/overview";
import { DeployButton } from "@/components/DeployButton";
import { cn } from "@/lib/utils";
import { ArrowUpRight, Rocket } from "@/components/icons";
import { GitBranch } from "@/components/icons-extra";
import { lazy, Suspense } from "react";
import { useParams, useSearchParams } from "react-router-dom";

const Deployments = lazy(() => import("@/pages/project/deployments").then((m) => ({ default: m.Deployments })));
const ProjectLogs = lazy(() => import("@/pages/project/logs").then((m) => ({ default: m.ProjectLogs })));
const Analytics = lazy(() => import("@/pages/project/analytics").then((m) => ({ default: m.Analytics })));
const Speed = lazy(() => import("@/pages/project/speed").then((m) => ({ default: m.Speed })));
const Domains = lazy(() => import("@/pages/project/domains").then((m) => ({ default: m.Domains })));
const Environment = lazy(() => import("@/pages/project/environment").then((m) => ({ default: m.Environment })));
const Redirects = lazy(() => import("@/pages/project/redirects").then((m) => ({ default: m.Redirects })));
const Cron = lazy(() => import("@/pages/project/cron").then((m) => ({ default: m.Cron })));
const Webhooks = lazy(() => import("@/pages/project/webhooks").then((m) => ({ default: m.Webhooks })));
const Services = lazy(() => import("@/pages/project/services").then((m) => ({ default: m.Services })));
const Settings = lazy(() => import("@/pages/project/settings").then((m) => ({ default: m.Settings })));

const TABS = [
  "overview",
  "deployments",
  "logs",
  "analytics",
  "speed",
  "domains",
  "environment",
  "redirects",
  "cron",
  "services",
  "webhooks",
  "settings",
] as const;
type Tab = (typeof TABS)[number];

// What each tab is for, said once at its top. Overview carries the header.
const TAB_HEAD: Record<string, [string, string]> = {
  deployments: ["Deployments", "Every build of this project, newest first. Production is what the main domain serves."],
  logs: ["Logs", "Build and runtime output from recent deployments, streamed as it happens."],
  analytics: ["Analytics", "Pageviews and visitors without cookies, or a third-party snippet of your choice."],
  speed: ["Speed insights", "Core Web Vitals measured in your visitors' browsers."],
  domains: ["Domains", "Every address this project answers on, generated and your own."],
  environment: ["Environment variables", "Stored encrypted. New values take effect on the next deployment."],
  redirects: ["Redirects", "Send old paths to their new home."],
  cron: ["Cron", "Redeploy a branch or call one of your endpoints on a schedule."],
  services: ["Services", "File uploads and a key-value store your app can call at /_runway, with nothing to host."],
  webhooks: ["Webhooks", "Signed POST requests to your endpoints for every deployment event."],
  settings: ["Settings", "Build, edge and data configuration for this project."],
};

const tabFallback = <Skeleton className="h-[260px] rounded-panel" />;

export default function ProjectPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { data: project, error: projErr } = useCached(
    id ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const { data: depsRes } = useCached(
    id ? `/api/v1/projects/${id}/deployments` : null,
    () => api.deployments(id),
    { ttl: 10_000 },
  );
  const deps = depsRes?.deployments ?? null;

  const tabParam = params.get("tab");
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? "")
    ? // SAFETY: membership checked against TABS on the line above.
      (tabParam as Tab)
    : "overview";
  const setTab = (t: Tab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });

  const live = deps?.find((d) => d.environment_id === "prod") ?? deps?.[0];

  if (projErr) {
    return (
      <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
        <EmptyState icon={Rocket} title="Project not found" hint="It was deleted, or the link is wrong." />
      </div>
    );
  }

  const projectUrl = project?.primary_url ?? project?.url;
  const url = projectUrl ? (projectUrl.startsWith("http") ? projectUrl : `https://${projectUrl}`) : null;
  const toolbarOn =
    ((project?.config?.site_toolbar as { enabled?: boolean } | undefined)?.enabled ?? true) !== false;
  const visitUrl =
    project && url && toolbarOn
      ? `/api/v1/projects/${project.id}/site-toolbar/launch?url=${encodeURIComponent(url)}`
      : url;

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <header className="surface relative mb-6 rounded-panel">
        {project ? (
          <RunwayCover
            id={project.id}
            deployments={deps ?? []}
            preset={project.preset}
            wide
            interactive
            className="h-[96px] w-full rounded-t-panel sm:h-[116px]"
          />
        ) : (
          <div className="skeleton h-[96px] rounded-t-panel rounded-b-none sm:h-[116px]" />
        )}
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 px-4 pb-4 sm:px-6 sm:pb-5">
          <div className="flex min-w-0 items-start gap-3 sm:items-end sm:gap-4">
            {project ? (
              <Avatar
                kind="project"
                id={project.id}
                name={project.name}
                hasAvatar={project.has_avatar}
                className="relative -mt-6 h-12 w-12 rounded-[12px] text-[19px] ring-4 ring-card sm:-mt-7 sm:h-16 sm:w-16 sm:rounded-[14px] sm:text-[24px]"
              />
            ) : (
              <div className="skeleton relative -mt-6 h-12 w-12 rounded-[12px] ring-4 ring-card sm:-mt-7 sm:h-16 sm:w-16" />
            )}
            <div className="min-w-0 pt-2 sm:pt-3">
              <h1 className="title-condensed truncate text-[24px] leading-tight sm:text-[28px]">{project?.name ?? " "}</h1>
              {project && (
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
                  {live && <StatusLabel d={live} className="text-[12.5px]" />}
                  {url && (
                    <span className="inline-flex min-w-0 items-center">
                      <a href={url} target="_blank" rel="noreferrer" className="truncate font-mono hover:text-foreground">
                        {url.replace(/^https?:\/\//, "")}
                      </a>
                      <CopyButton value={url} label="Copy URL" className="h-6 w-6" />
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 font-mono">
                    <GitBranch className="h-3 w-3" />
                    {project.repo_provider === "upload" ? "upload" : `${project.repo_full_name}`}
                    <span className="text-faint">{project.repo_branch}</span>
                  </span>
                </div>
              )}
            </div>
          </div>
          {project && (
            <div className="flex items-center gap-2">
              {visitUrl && (
                <a href={visitUrl} target="_blank" rel="noreferrer">
                  <Button variant="outline">
                    Visit <ArrowUpRight />
                  </Button>
                </a>
              )}
              <DeployButton project={project} />
            </div>
          )}
        </div>
      </header>

      {/* The rail carries project navigation on lg+; this strip is the mobile twin. */}
      <div className="no-scrollbar -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 lg:hidden">
        {TABS.map((t) => (
          <button
            key={t}
            onPointerEnter={() => prefetchProjectTab(t)}
            onClick={() => setTab(t)}
            aria-current={tab === t ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-2.5 pb-2.5 pt-1 text-[13.5px] capitalize transition-colors",
              tab === t
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t}
          </button>
        ))}
      </div>
      {project && TAB_HEAD[tab] && (
        <div className="mb-6" data-testid="tab-head">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em]">{TAB_HEAD[tab][0]}</h2>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{TAB_HEAD[tab][1]}</p>
        </div>
      )}
      {project && (
        <Suspense fallback={tabFallback}>
          {tab === "overview" && <Overview id={id} project={project} deps={deps} />}
          {tab === "deployments" && <Deployments id={id} project={project} />}
          {tab === "logs" && <ProjectLogs id={id} />}
          {tab === "environment" && <Environment id={id} project={project} />}
          {tab === "analytics" && <Analytics id={id} project={project} />}
          {tab === "speed" && <Speed id={id} project={project} />}
          {tab === "cron" && <Cron id={id} />}
          {tab === "services" && <Services id={id} />}
          {tab === "redirects" && <Redirects id={id} />}
          {tab === "domains" && <Domains id={id} deps={deps} project={project} />}
          {tab === "webhooks" && <Webhooks id={id} />}
          {tab === "settings" && <Settings id={id} project={project} />}
        </Suspense>
      )}
    </div>
  );
}
