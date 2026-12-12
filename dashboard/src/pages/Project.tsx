import { api, type Project } from "@/lib/api";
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
import { ArrowUpRight, GitBranch, Rocket } from "lucide-react";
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

  useEffect(() => {
    setProject(undefined);
    api.project(id).then(setProject).catch(() => setProject(null));
  }, [id]);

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
      <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          {project ? (
            <Avatar kind="project" id={project.id} name={project.name} hasAvatar={project.has_avatar} className="h-12 w-12 text-[17px]" />
          ) : (
            <div className="skeleton h-12 w-12 rounded-[7px]" />
          )}
          <div className="min-w-0">
            <h1 className="title-condensed truncate text-[28px] leading-tight">{project?.name ?? " "}</h1>
            {project && (
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
                {project.latest_deployment && <StatusLabel d={project.latest_deployment} className="text-[12.5px]" />}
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
      </header>

      {/* The rail carries project navigation on lg+; this strip is the mobile twin. */}
      <div className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0 lg:hidden">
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
