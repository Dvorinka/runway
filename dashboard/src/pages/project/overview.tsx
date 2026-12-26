import { api, type Deployment, type Project, type Usage } from "@/lib/api";
import { Button, CopyButton, EmptyState, EnvChip, Skeleton, StatusLabel, TimeAgo } from "@/components/ui";
import { RunwayStrip } from "@/components/viz/RunwayStrip";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { DeployButton } from "@/components/DeployButton";
import { LivePreview } from "@/components/LivePreview";
import { Preflight } from "@/components/Preflight";
import { duration, firstLine, fmtBytes } from "@/lib/utils";
import { useCached } from "@/lib/cache";
import { Rocket, ScrollText } from "@/components/icons";
import { GitBranch, GitCommitHorizontal, History } from "@/components/icons-extra";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const hostOf = (u: string) => u.replace(/^https?:\/\//, "");

function hrefOf(dep: Deployment, host?: string | null): string | null {
  if (!host) return null;
  if (host.startsWith("http")) return host;
  const scheme = dep.url?.split("://")[0] || "https";
  return `${scheme}://${host}`;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-baseline gap-3 py-2">
      <dt className="text-[12.5px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-[13.5px]">{children}</dd>
    </div>
  );
}

function UsagePanel({ id }: { id: string }) {
  const [u, setU] = useState<Usage | null>(null);
  useEffect(() => {
    api.projectUsage(id, 30).then(setU).catch(() => {});
  }, [id]);
  const rate = u && u.succeeded + u.failed ? Math.round((u.succeeded / (u.succeeded + u.failed)) * 100) : null;
  const mins = u ? Math.round(u.build_seconds / 60) : 0;
  const cells: [string, string][] = u
    ? [
        ["Deployments", String(u.deployments)],
        ["Ready", rate === null ? "–" : `${rate}%`],
        ["Build time", mins < 1 && u.build_seconds ? `${u.build_seconds}s` : `${mins}m`],
        ["Bandwidth", fmtBytes(u.bandwidth_bytes)],
      ]
    : [];
  return (
    <section className="surface rounded-panel">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h3 className="text-[14px] font-semibold">Last 30 days</h3>
        <Link to="/usage" className="text-[12.5px] text-muted-foreground hover:text-foreground">
          Usage
        </Link>
      </div>
      {u === null ? (
        <Skeleton className="m-4 h-16" />
      ) : (
        <dl className="grid grid-cols-2 divide-x divide-y divide-border">
          {cells.map(([k, v]) => (
            <div key={k} className="px-4 py-3">
              <dt className="text-[12px] text-muted-foreground">{k}</dt>
              <dd className="designator mt-1 text-[26px]">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export function Overview({
  id,
  project,
  deps: parentDeps,
}: {
  id: string;
  project: Project;
  deps?: Deployment[] | null;
}) {
  const [fetchedDeps, setFetchedDeps] = useState<Deployment[] | null>(null);
  const { data: domainList } = useCached(`/api/v1/projects/${id}/domains`, () => api.domains(id));
  const domains = domainList?.domains ?? [];
  const [envCount, setEnvCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const deps = parentDeps !== undefined ? parentDeps : fetchedDeps;
  const productionId = project.production_deployment_id;
  const listedProd = deps?.find((d) => d.id === productionId);
  const { data: fetchedProd, error: productionError } = useCached(
    productionId && deps && !listedProd ? `/api/v1/deployments/${productionId}` : null,
    () => api.deployment(productionId ?? ""),
  );
  const prod = listedProd ?? (fetchedProd?.id === productionId ? fetchedProd : undefined);

  useEffect(() => {
    if (parentDeps === undefined) {
      api.deployments(id).then((r) => setFetchedDeps(r.deployments)).catch((e) => setError(e.message));
    }
    api.getEnv(id).then((r) => setEnvCount(r.env.length)).catch(() => setEnvCount(0));
  }, [id, parentDeps]);

  if (deps === null) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[340px] rounded-panel" />
        <Skeleton className="h-24" />
        {error && <p className="text-[13px] text-stop">{error}</p>}
      </div>
    );
  }

  const previews = deps.filter((d) => d.environment_id !== "prod").slice(0, 5);

  if (deps.length === 0) {
    return (
      <div className="space-y-6">
        <EmptyState
          icon={Rocket}
          title="Ready for its first deployment"
          hint={
            project.repo_provider === "upload"
              ? "Upload a folder, drop files on the Deployments tab, or run runway deploy from a linked directory."
              : `Deploy ${project.repo_branch} now, or push to it and Runway builds automatically.`
          }
        >
          <DeployButton project={project} />
        </EmptyState>
      </div>
    );
  }

  const primaryUrl = project.primary_url ?? project.url;
  const live = prod?.conclusion === "succeeded" && ["running", "unhealthy"].includes(prod.computed_status ?? prod.container_status ?? "")
    ? primaryUrl
    : null;
  const custom = domains
    .map((domain) => ({ domain, url: `${primaryUrl?.split("://")[0] ?? "https"}://${domain.hostname}` }))
    .sort((a, b) => Number(b.url === primaryUrl) - Number(a.url === primaryUrl));
  const aliases: { label: string; url: string }[] = [];
  if (prod) {
    const push = (label: string, host?: string | null) => {
      const u = hrefOf(prod, host);
      if (u && !aliases.some((a) => a.url === u)) aliases.push({ label, url: u });
    };
    push("Production alias", project.url);
    push("Branch alias", prod.urls?.branch);
    push("Deployment URL", prod.urls?.immutable);
  }
  const canRollback = !!prod?.prod_state?.previous_deployment_id;

  return (
    <div className="space-y-8">
      <Preflight
        ready={envCount !== null}
        done={{
          deploy: deps.length > 0,
          live: !!prod,
          domain: domains.length > 0,
          env: (envCount ?? 0) > 0,
        }}
      />

      <section className="overflow-hidden surface rounded-panel" aria-labelledby="prod-h">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <h2 id="prod-h" className="flex items-center gap-2.5 text-[15px] font-semibold">
            Production deployment
            {prod && <EnvChip env="prod" />}
          </h2>
          {prod && (
            <div className="flex items-center gap-2">
              {canRollback && (
                <Link to={`/deployments/${prod.prod_state?.previous_deployment_id}`}>
                  <Button variant="ghost" size="sm">
                    <History /> Previous
                  </Button>
                </Link>
              )}
              <Link to={`/deployments/${prod.id}`}>
                <Button variant="outline" size="sm">
                  <ScrollText /> Build logs
                </Button>
              </Link>
            </div>
          )}
        </div>
        {prod ? (
          <div className="grid grid-cols-1 gap-6 p-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            {live ? (
              <LivePreview
                url={live}
                deploymentId={prod.id}
                preferPrimary
                projectId={id}
                launchToolbar={
                  ((project.config?.site_toolbar as { enabled?: boolean } | undefined)?.enabled ?? true) !== false
                }
              />
            ) : (
              <div className="flex aspect-[16/10] flex-col items-center justify-center gap-1.5 rounded-card border border-dashed border-rule-strong px-4 text-center text-[13px] text-muted-foreground">
                <p>
                  {prod.conclusion !== "succeeded"
                    ? `Latest production deployment ${prod.conclusion ?? prod.status}`
                    : `Production container is ${prod.computed_status ?? prod.container_status ?? "unavailable"} - check deployment logs`}
                </p>
              </div>
            )}
            <div className="min-w-0">
              <dl className="divide-y divide-border">
                <Fact label="Status">
                  <StatusLabel d={prod} />
                </Fact>
                {custom.length > 0 && <Fact label="Custom domains">
                  <ul className="space-y-1">
                    {custom.map(({ domain: d, url }) => (
                      <li key={d.id} className="flex min-w-0 items-center gap-1.5">
                        <a href={url} target="_blank" rel="noreferrer" className="truncate font-mono text-[12.5px] font-medium hover:underline">
                          {d.hostname}
                        </a>
                        {url === primaryUrl && <span className="shrink-0 rounded-chip border border-border px-1.5 text-[11px] text-muted-foreground">Primary</span>}
                        {d.status !== "active" && <span className="text-[11.5px] text-hold">{d.status}</span>}
                        <CopyButton value={url} label={`Copy ${d.hostname} URL`} className="ml-auto h-6 w-6 shrink-0" />
                      </li>
                    ))}
                  </ul>
                </Fact>}
                {aliases.length > 0 && <Fact label="Runway domains">
                  <ul className="space-y-1">
                    {aliases.map((a) => (
                      <li key={a.url} className="flex min-w-0 items-center gap-1">
                        <a href={a.url} target="_blank" rel="noreferrer" className="truncate font-mono text-[12.5px] text-muted-foreground hover:text-foreground" title={a.label}>
                          {hostOf(a.url)}
                        </a>
                        <CopyButton value={a.url} label={`Copy ${a.label.toLowerCase()} URL`} className="h-6 w-6" />
                      </li>
                    ))}
                  </ul>
                </Fact>}
                <Fact label="Source">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 font-mono text-[12.5px]">
                      <GitBranch className="h-3 w-3 text-muted-foreground" /> {prod.branch}
                      <GitCommitHorizontal className="ml-1 h-3 w-3 text-muted-foreground" /> {prod.commit_sha.slice(0, 7)}
                    </span>
                    {firstLine(prod.commit_meta?.message) && (
                      <span className="truncate text-[13px] text-muted-foreground">{firstLine(prod.commit_meta?.message)}</span>
                    )}
                  </div>
                </Fact>
                <Fact label="Created">
                  <TimeAgo at={prod.created_at} />
                  {prod.commit_meta?.author && <span className="text-muted-foreground"> by {prod.commit_meta.author}</span>}
                  {duration(prod.created_at, prod.concluded_at) && (
                    <span className="ml-2 font-mono text-[12px] text-muted-foreground">
                      built in {duration(prod.created_at, prod.concluded_at)}
                    </span>
                  )}
                </Fact>
                <Fact label="Recent">
                  <Link to="?tab=deployments" className="block" aria-label="All deployments">
                    <RunwayStrip deployments={deps} slots={14} />
                  </Link>
                </Fact>
              </dl>
            </div>
          </div>
        ) : (
          <div className="p-5">
            <p className="text-[13.5px] text-muted-foreground">
              {productionError ? "Couldn't load the production deployment." : productionId ? "Loading the production deployment…" : "No deployment serves the production domain yet."}
            </p>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">{previews.length ? "Preview deployments" : "Latest deployments"}</h2>
            <Link to="?tab=deployments" className="text-[13px] text-muted-foreground hover:text-foreground">
              All deployments
            </Link>
          </div>
          <DeploymentList>
            {(previews.length ? previews : deps.slice(0, 5)).map((d) => (
              <DeploymentRow key={d.id} d={d} />
            ))}
          </DeploymentList>
        </section>
        <UsagePanel id={id} />
      </div>
    </div>
  );
}
