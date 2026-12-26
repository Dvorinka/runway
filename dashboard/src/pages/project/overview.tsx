import { api, type Deployment, type Project, type Usage } from "@/lib/api";
import { Button, CopyButton, EmptyState, Segmented, Skeleton, StatusLabel, TimeAgo } from "@/components/ui";
import { HistoryBars } from "@/components/viz/HistoryBars";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { DeployButton } from "@/components/DeployButton";
import { RunwaySplit } from "@/components/RunwaySplit";
import { SiteThumb } from "@/components/SiteThumb";
import { Preflight } from "@/components/Preflight";
import { useWidth } from "@/lib/useWidth";
import { cn, duration, firstLine, fmtBytes } from "@/lib/utils";
import { useCached } from "@/lib/cache";
import { Monitor, Rocket, ScrollText } from "@/components/icons";
import { GitBranch, History, RefreshCw, Smartphone } from "@/components/icons-extra";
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
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="mt-1 min-w-0 text-[14px]">{children}</dd>
    </div>
  );
}

function UsageFigures({ id }: { id: string }) {
  const [u, setU] = useState<Usage | null>(null);
  useEffect(() => {
    api.projectUsage(id, 30).then(setU).catch(() => {});
  }, [id]);
  if (u === null) return <Skeleton className="h-[76px]" />;
  const rate = u.succeeded + u.failed ? Math.round((u.succeeded / (u.succeeded + u.failed)) * 100) : null;
  const mins = Math.round(u.build_seconds / 60);
  const cells: [string, string][] = [
    ["Deployments", String(u.deployments)],
    ["Ready", rate === null ? "–" : `${rate}%`],
    ["Build time", mins < 1 && u.build_seconds ? `${u.build_seconds}s` : `${mins}m`],
    ["Bandwidth", fmtBytes(u.bandwidth_bytes)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
      {cells.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[13px] text-muted-foreground">{k}</dt>
          <dd className="figure mt-1 text-[26px]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What production serves: its facts, the runway, and the site itself. */
function ProductionCard({ prod, live, facts, preset }: { prod: Deployment; live: boolean; facts: React.ReactNode; preset?: string | null }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [reload, setReload] = useState(0);
  const wide = width >= 720;
  const picture = (
    <>
      {live ? (
        <div className={cn("h-full", device === "phone" && "mx-auto w-[260px]")}>
          <SiteThumb
            key={reload}
            deploymentId={prod.id}
            primary
            preset={preset}
            pageWidth={device === "phone" ? 390 : 1280}
            slantHeight={wide && device === "desktop" ? 436 : null}
            label="Production"
          />
        </div>
      ) : (
        <p className="flex h-full items-center justify-center bg-raised pl-32 pr-8 text-center text-[13.5px] text-muted-foreground max-md:px-6">
          {prod.conclusion !== "succeeded"
            ? `The production deployment ended as ${prod.conclusion ?? prod.status}.`
            : `The production container is ${prod.computed_status ?? prod.container_status ?? "unavailable"}. Its logs say why.`}
        </p>
      )}
      {live && (
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-[11px] bg-canvas p-1">
          <Segmented
            label="Screen"
            className="h-8 bg-transparent p-0"
            value={device}
            onChange={setDevice}
            options={[
              { value: "desktop", label: <Monitor />, title: "Desktop" },
              { value: "phone", label: <Smartphone />, title: "Phone" },
            ]}
          />
          <Button variant="ghost" size="sm" aria-label="Reload the picture" title="Reload" className="h-8 w-8 px-0" onClick={() => setReload((n) => n + 1)}>
            <RefreshCw />
          </Button>
        </div>
      )}
    </>
  );
  return (
    <div ref={ref} aria-label="Production site">
      {width === 0 ? (
        <Skeleton className="h-[436px] rounded-panel" />
      ) : wide ? (
        <RunwaySplit height={436} pic="62%" gap={20} words={facts} picture={picture} />
      ) : (
        <div className="surface overflow-hidden rounded-panel">
          <div className="relative h-[230px]">{picture}</div>
          {facts}
        </div>
      )}
    </div>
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

  const domainsShown = [
    ...custom.map(({ domain: d, url }) => ({ key: d.id, url, note: d.status !== "active" ? d.status : null })),
    ...aliases.map((a) => ({ key: a.url, url: a.url, note: null })),
  ];

  return (
    <div className="space-y-10">
      <Preflight ready={envCount !== null && !!domainList} done={{ domain: domains.length > 0, env: (envCount ?? 0) > 0 }} />

      <section aria-labelledby="prod-h">
        <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-3">
          <h2 id="prod-h" className="text-[16px] font-semibold tracking-[-0.015em]">
            Production
          </h2>
          {prod && (
            <div className="flex items-center gap-1">
              {canRollback && (
                <Link to={`/deployments/${prod.prod_state?.previous_deployment_id}`}>
                  <Button variant="ghost" size="sm">
                    <History /> Previous
                  </Button>
                </Link>
              )}
              <Link to={`/deployments/${prod.id}`}>
                <Button variant="ghost" size="sm">
                  <ScrollText /> Build logs
                </Button>
              </Link>
            </div>
          )}
        </div>
        {prod ? (
          <ProductionCard
            prod={prod}
            live={!!live}
            preset={project.preset}
            facts={
            <dl className="min-w-0 space-y-4 p-5 sm:p-6">
              <Fact label="Status">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <StatusLabel d={prod} className="text-[14px]" />
                  <span className="text-[13px] text-muted-foreground">
                    <TimeAgo at={prod.created_at} />
                    {prod.commit_meta?.author && ` by ${prod.commit_meta.author}`}
                    {duration(prod.created_at, prod.concluded_at) && `, built in ${duration(prod.created_at, prod.concluded_at)}`}
                  </span>
                </span>
              </Fact>
              {domainsShown.length > 0 && (
                <Fact label="Domains">
                  <ul>
                    {domainsShown.slice(0, 4).map((d) => (
                      <li key={d.key} className="group/domain flex h-7 min-w-0 items-center gap-1.5">
                        <a href={d.url} target="_blank" rel="noreferrer" className="truncate underline-offset-2 hover:underline">
                          {hostOf(d.url)}
                        </a>
                        {d.note && <span className="text-[12.5px] text-hold">{d.note}</span>}
                        <CopyButton
                          value={d.url}
                          label={`Copy ${hostOf(d.url)}`}
                          className="h-6 w-6 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/domain:opacity-100 pointer-coarse:opacity-100"
                        />
                      </li>
                    ))}
                  </ul>
                </Fact>
              )}
              <Fact label="Source">
                <span className="block truncate">{firstLine(prod.commit_meta?.message) || "No commit message"}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <GitBranch className="h-3.5 w-3.5" /> {prod.branch}
                  <span className="ml-1 font-mono text-[12.5px]">{prod.commit_sha.slice(0, 7)}</span>
                </span>
              </Fact>
              <Fact label="Last 20 deployments">
                <HistoryBars deployments={deps} className="mt-1.5 max-w-[320px]" />
              </Fact>
            </dl>
            }
          />
        ) : (
          <p className="surface rounded-panel p-5 text-[13.5px] text-muted-foreground">
            {productionError ? "Couldn't load the production deployment." : productionId ? "Loading the production deployment…" : "No deployment serves the production domain yet."}
          </p>
        )}
      </section>

      <section aria-labelledby="usage-h">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="usage-h" className="text-[16px] font-semibold tracking-[-0.015em]">
            Last 30 days
          </h2>
          <Link to="/usage" className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
            Usage
          </Link>
        </div>
        <UsageFigures id={id} />
      </section>

      <section aria-labelledby="latest-h">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="latest-h" className="text-[16px] font-semibold tracking-[-0.015em]">
            {previews.length ? "Previews" : "Latest deployments"}
          </h2>
          <Link to="?tab=deployments" className="text-[13px] text-muted-foreground transition-colors hover:text-foreground">
            All deployments
          </Link>
        </div>
        <DeploymentList>
          {(previews.length ? previews : deps.slice(0, 5)).map((d) => (
            <DeploymentRow key={d.id} d={d} />
          ))}
        </DeploymentList>
      </section>
    </div>
  );
}
