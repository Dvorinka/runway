import { api } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { prefetchProjectTab } from "@/lib/prefetch";
import { Avatar, Button, EmptyState, Page, PageHeader, Skeleton } from "@/components/ui";
import { Overview } from "@/pages/project/overview";
import { DeployButton } from "@/components/DeployButton";
import { centerInStrip, cn } from "@/lib/utils";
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

// What each tab is for, said once at its top. Overview shows the project.
const TAB_HEAD: Record<Exclude<Tab, "overview">, [string, string]> = {
  deployments: ["Deployments", "Every build of this project, newest first."],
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


  if (projErr) {
    return (
      <Page>
        <EmptyState icon={Rocket} title="Project not found" hint="It was deleted, or the link is wrong." />
      </Page>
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
  // The empty overview keeps its one primary action inside the empty card.
  const emptyOverview =
    tab === "overview" && deps !== null && deps.length === 0;

  const actions = project && (
    <div className="flex items-center gap-2">
      {visitUrl && (
        <a href={visitUrl} target="_blank" rel="noreferrer">
          <Button variant="outline">
            Visit <ArrowUpRight />
          </Button>
        </a>
      )}
      {!emptyOverview && <DeployButton project={project} />}
    </div>
  );

  return (
    <Page>
      {/* The rail names the project on lg+; phones get its name and tabs here. */}
      {project && tab !== "overview" && <p className="mb-3 text-[14px] font-semibold lg:hidden">{project.name}</p>}
      <div className="no-scrollbar -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 lg:hidden">
        {TABS.map((t) => (
          <button
            key={t}
            ref={tab === t ? centerInStrip : undefined}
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
      {!project ? (
        <Skeleton className="mb-6 h-12 w-72" />
      ) : tab === "overview" ? (
        <header className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <Avatar kind="project" id={project.id} name={project.name} hasAvatar={project.has_avatar} className="h-11 w-11 text-[17px]" />
            <div className="min-w-0">
              <h1 className="page-title truncate text-[25px] leading-[1.15] sm:text-[28px]">{project.name}</h1>
              {project.repo_provider !== "upload" && (
                <p className="flex items-center gap-1.5 truncate text-[13.5px] text-muted-foreground">
                  <GitBranch className="h-3.5 w-3.5" />
                  {project.repo_full_name}, {project.repo_branch}
                </p>
              )}
            </div>
          </div>
          {actions}
        </header>
      ) : (
        <PageHeader
          title={TAB_HEAD[tab][0]}
          description={TAB_HEAD[tab][1]}
          actions={tab === "deployments" && actions}
        />
      )}
      {project && (
        <Suspense fallback={tabFallback}>
          {tab === "overview" && <Overview id={id} project={project} deps={deps} />}
          {tab === "deployments" && <Deployments id={id} />}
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
    </Page>
  );
}
