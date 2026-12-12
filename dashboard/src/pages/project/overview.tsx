import { api, type Deployment, type Domain, type Project, type Usage } from "@/lib/api";
import { Button, CopyButton, EmptyState, EnvChip, Skeleton, StatusLabel, TimeAgo } from "@/components/ui";
import { RunwayStrip } from "@/components/viz/RunwayStrip";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { DeployButton } from "@/components/DeployButton";
import { Preflight } from "@/pages/project/deployments";
import { cn, duration, firstLine, fmtBytes } from "@/lib/utils";
import { ArrowUpRight, GitBranch, GitCommitHorizontal, History, Rocket, ScrollText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

const hostOf = (u: string) => u.replace(/^https?:\/\//, "");

function hrefOf(dep: Deployment, host?: string | null): string | null {
  if (!host) return null;
  if (host.startsWith("http")) return host;
  const scheme = dep.url?.split("://")[0] || "https";
  return `${scheme}://${host}`;
}

/** The live site, rendered at desktop width and scaled into the card. */
export function LivePreview({ url, className }: { url: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${hostOf(url)}`}
      className={cn(
        "group relative block overflow-hidden rounded-card border border-border bg-raised",
        className,
      )}
    >
      <div ref={box} className="relative aspect-[16/10] w-full">
        <iframe
          src={url}
          title="Live preview"
          loading="lazy"
          tabIndex={-1}
          sandbox="allow-scripts allow-forms allow-popups allow-modals"
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white"
          style={{ width: 1280, height: 800, transform: `scale(${scale})` }}
        />
      </div>
      <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-[6px] bg-[#0f131a]/80 px-2 py-1 text-[12px] font-medium text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        Open site <ArrowUpRight className="h-3.5 w-3.5" />
      </span>
    </a>
  );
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
    <section className="rounded-card border border-border bg-card">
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

export function Overview({ id, project }: { id: string; project: Project }) {
  const [deps, setDeps] = useState<Deployment[] | null>(null);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [envCount, setEnvCount] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.deployments(id).then((r) => setDeps(r.deployments)).catch((e) => setError(e.message));
    api.domains(id).then((r) => setDomains(r.domains)).catch(() => {});
    api.getEnv(id).then((r) => setEnvCount(r.env.length)).catch(() => setEnvCount(0));
  }, [id]);

  if (deps === null) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[340px] rounded-panel" />
        <Skeleton className="h-24" />
        {error && <p className="text-[13px] text-stop">{error}</p>}
      </div>
    );
  }

  const prod =
    deps.find((d) => d.id === project.production_deployment_id) ??
    deps.find((d) => d.conclusion === "succeeded" && d.environment_id === "prod") ??
    deps.find((d) => d.conclusion === "succeeded") ??
    null;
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

  const live = prod ? hrefOf(prod, prod.urls?.environment ?? prod.urls?.branch ?? prod.urls?.immutable) ?? prod.url ?? null : null;
  const aliases: { label: string; url: string }[] = [];
  if (prod) {
    const push = (label: string, host?: string | null) => {
      const u = hrefOf(prod, host);
      if (u && !aliases.some((a) => a.url === u)) aliases.push({ label, url: u });
    };
    push("Production", prod.urls?.environment);
    push("Branch", prod.urls?.branch);
    push("This deployment", prod.urls?.immutable);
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

      <section className="overflow-hidden rounded-panel border border-border bg-card" aria-labelledby="prod-h">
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
              <LivePreview url={live} />
            ) : (
              <div className="flex aspect-[16/10] items-center justify-center rounded-card border border-dashed border-rule-strong text-[13px] text-muted-foreground">
                No public URL yet
              </div>
            )}
            <div className="min-w-0">
              <dl className="divide-y divide-border">
                <Fact label="Status">
                  <StatusLabel d={prod} />
                </Fact>
                <Fact label="Domains">
                  <ul className="space-y-1">
                    {domains.map((d) => (
                      <li key={d.id} className="flex min-w-0 items-center gap-1.5">
                        <a href={`https://${d.hostname}`} target="_blank" rel="noreferrer" className="truncate font-mono text-[12.5px] font-medium hover:underline">
                          {d.hostname}
                        </a>
                        {d.status !== "active" && <span className="text-[11.5px] text-hold">{d.status}</span>}
                      </li>
                    ))}
                    {aliases.map((a) => (
                      <li key={a.url} className="flex min-w-0 items-center gap-1">
                        <a href={a.url} target="_blank" rel="noreferrer" className="truncate font-mono text-[12.5px] text-muted-foreground hover:text-foreground" title={a.label}>
                          {hostOf(a.url)}
                        </a>
                        <CopyButton value={a.url} label={`Copy ${a.label.toLowerCase()} URL`} className="h-6 w-6" />
                      </li>
                    ))}
                  </ul>
                </Fact>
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
              No deployment has reached Ready yet. The newest one is below.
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
