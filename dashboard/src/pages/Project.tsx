import { api, type Deployment, type Project } from "@/lib/api";
import { RunwayCover } from "@/components/viz/RunwayCover";
import { Avatar, Button, CopyButton, EmptyState, StatusLabel } from "@/components/ui";
import { Analytics } from "@/pages/project/analytics";
import { Cron } from "@/pages/project/cron";
import { Overview } from "@/pages/project/overview";
import { Deployments } from "@/pages/project/deployments";
import { Domains } from "@/pages/project/domains";
import { Environment } from "@/pages/project/environment";
import { ProjectLogs } from "@/pages/project/logs";
import { Redirects } from "@/pages/project/redirects";
import { Settings } from "@/pages/project/settings";
import { Speed } from "@/pages/project/speed";
import { Webhooks } from "@/pages/project/webhooks";
import { DeployButton } from "@/components/DeployButton";
import { cn } from "@/lib/utils";
import { ArrowUpRight, GitBranch, Rocket } from "@/components/icons";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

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
  cron: ["Cron", "Redeploy a branch on a schedule."],
  webhooks: ["Webhooks", "Signed POST requests to your endpoints for every deployment event."],
  settings: ["Settings", "Build, edge and data configuration for this project."],
};

export default function ProjectPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [project, setProject] = useState<Project | null | undefined>(undefined);
  const tabParam = params.get("tab");
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? "")
    ? // SAFETY: membership checked against TABS on the line above.
      (tabParam as Tab)
    : "overview";
  const setTab = (t: Tab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });

  const [deps, setDeps] = useState<Deployment[]>([]);
  useEffect(() => {
    setProject(undefined);
    setDeps([]);
    api.project(id).then(setProject).catch(() => setProject(null));
    api.deployments(id).then((r) => setDeps(r.deployments)).catch(() => {});
  }, [id]);
  const live = deps.find((d) => d.environment_id === "prod") ?? deps[0];

  if (project === null) {
    return (
      <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
        <EmptyState icon={Rocket} title="Project not found" hint="It was deleted, or the link is wrong." />
      </div>
    );
  }

  const url = project?.url ? (project.url.startsWith("http") ? project.url : `https://${project.url}`) : null;

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <header className="surface mb-6 overflow-hidden rounded-panel">
        {project ? (
          <RunwayCover id={project.id} deployments={deps} wide className="h-[96px] w-full sm:h-[120px]" />
        ) : (
          <div className="skeleton h-[96px] rounded-none sm:h-[120px]" />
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
              {url && (
                <a href={url} target="_blank" rel="noreferrer">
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
      {project !== undefined && TAB_HEAD[tab] && (
        <div className="mb-6" data-testid="tab-head">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em]">{TAB_HEAD[tab][0]}</h2>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{TAB_HEAD[tab][1]}</p>
        </div>
      )}
      {project === undefined ? null : (
        <>
          {tab === "overview" && <Overview id={id} project={project} />}
          {tab === "deployments" && <Deployments id={id} project={project} />}
          {tab === "logs" && <ProjectLogs id={id} />}
          {tab === "environment" && <Environment id={id} />}
          {tab === "analytics" && <Analytics id={id} />}
          {tab === "speed" && <Speed id={id} />}
          {tab === "cron" && <Cron id={id} />}
          {tab === "redirects" && <Redirects id={id} />}
          {tab === "domains" && <Domains id={id} />}
          {tab === "webhooks" && <Webhooks id={id} />}
          {tab === "settings" && <Settings id={id} project={project} />}
        </>
      )}
    </div>
  );
}
