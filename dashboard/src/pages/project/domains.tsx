import { api, ApiRequestError, type AffectedItem, type Deployment, type Domain, type Project } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { Lamp } from "@/components/brand";
import { Chip } from "@/components/SettingsShell";
import { toast } from "@/components/Toast";
import { Badge, Button, CopyButton, EmptyState, Input, SectionHead } from "@/components/ui";
import { ArrowUpRight, Globe } from "@/components/icons";
import { Link2 } from "@/components/icons-extra";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Domains({ id, deps: parentDeps, project }: { id: string; deps?: Deployment[] | null; project: Project }) {
  const [domains, setDomains] = useState<Domain[]>([]);
  const { data: fetchedDeps } = useCached(
    parentDeps === undefined ? `/api/v1/projects/${id}/deployments` : null,
    () => api.deployments(id),
    { ttl: 10_000 },
  );
  const deps = parentDeps !== undefined ? (parentDeps ?? []) : (fetchedDeps?.deployments ?? []);
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState("");
  const [pendingRemove, setPendingRemove] = useState<{
    id: string;
    hostname: string;
    affected: AffectedItem[];
  } | null>(null);
  const [savingPrimary, setSavingPrimary] = useState(false);
  const [savingToolbar, setSavingToolbar] = useState(false);
  const primaryHost = project.primary_url?.replace(/^https?:\/\//, "");
  const primaryUrl = project.primary_url ?? project.url;
  const scheme = project.url?.split("://")[0] ?? "https";
  const toolbarCfg = (project.config?.site_toolbar ?? {}) as { enabled?: boolean };
  const [toolbarEnabled, setToolbarEnabled] = useState(toolbarCfg.enabled !== false);
  useEffect(() => {
    const cfg = (project.config?.site_toolbar ?? {}) as { enabled?: boolean };
    setToolbarEnabled(cfg.enabled !== false);
  }, [project.config?.site_toolbar]);
  const snippet = `<script defer src="/_runway/toolbar/loader.js"></script>`;

  const load = () => {
    api.domains(id).then((r) => setDomains(r.domains)).catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
  }, [id]);

  const d0 = deps[0];
  const seen = new Set<string>();
  const auto: { label: string; host: string }[] = [];
  for (const [label, host] of [
    ["Environment", d0?.urls?.environment],
    ["Branch preview", d0?.urls?.branch],
    ["Immutable", d0?.urls?.immutable],
  ] as const) {
    if (host && !seen.has(host)) {
      seen.add(host);
      auto.push({ label, host });
    }
  }

  async function removeDomain(d: Domain, confirmed: boolean) {
    setError("");
    try {
      await api.deleteDomain(id, d.id, confirmed);
      setPendingRemove(null);
      toast("Domain removed", "off");
      load();
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "requires_confirmation") {
        setPendingRemove({ id: d.id, hostname: d.hostname, affected: e.affected ?? [] });
      } else {
        setError(e instanceof Error ? e.message : "failed");
      }
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.addDomain(id, hostname);
      setHostname("");
      toast("Domain added", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      {auto.length > 0 && (
        <section>
          <SectionHead icon={Globe} title="Automatic">
            Issued for every deployment: environment, branch previews, and the immutable build URL.
          </SectionHead>
          <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
            {auto.map((a) => (
              <li key={a.host} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Badge variant="secondary">{a.label}</Badge>
                  <a
                    href={`${scheme}://${a.host}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate font-mono text-[13px] hover:text-foreground hover:underline"
                  >
                    {a.host}
                  </a>
                </div>
                <CopyButton value={`${scheme}://${a.host}`} label={`Copy ${a.label.toLowerCase()} URL`} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <SectionHead icon={Link2} title="Custom domains">
          Point DNS at this instance (or assign via Cloudflare), then verify.
        </SectionHead>
        <form onSubmit={add} className="surface mb-4 flex gap-2 rounded-panel p-3">
          <Input
            placeholder="app.example.com"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            required
          />
          <Button type="submit" size="sm" className="shrink-0">
            Add domain
          </Button>
        </form>
        <Err msg={error} />
        {domains.length === 0 ? (
          <EmptyState
            icon={Link2}
            title="Add a domain"
            hint="Add a domain you own, point its DNS at this instance, then verify."
          />
        ) : (
          <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
            {[...domains]
              .sort((a, b) => Number(b.hostname === primaryHost) - Number(a.hostname === primaryHost))
              .map((d) => {
              const active = d.status === "active";
              const primary = primaryHost === d.hostname;
              const productionRoute = active && d.type === "route" && (!d.environment_id || d.environment_id === "prod");
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Lamp tone={active ? "go" : "hold"} size={7} />
                    <span className="truncate font-mono text-[13.5px] font-medium">{d.hostname}</span>
                    <CopyButton value={`${scheme}://${d.hostname}`} label="Copy domain URL" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={active ? "go" : "hold"}>{active ? "Active" : d.status}</Chip>
                    {primary && <Badge variant="outline">Primary</Badge>}
                    {productionRoute && !primary && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={savingPrimary}
                        onClick={async () => {
                          setSavingPrimary(true);
                          setError("");
                          try {
                            await api.patchProject(id, { config: { primary_domain: d.hostname } });
                            toast("Primary domain updated", "go");
                          } catch (e) {
                            setError(e instanceof Error ? e.message : "Couldn't update the primary domain");
                          } finally {
                            setSavingPrimary(false);
                          }
                        }}
                      >
                        Make primary
                      </Button>
                    )}
                    {!active && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            api
                              .assignCloudflareDomain(id, d.id)
                              .then(() => {
                                toast("Assigned via Cloudflare", "go");
                                load();
                              })
                              .catch((e) => setError(e.message))
                          }
                        >
                          Assign via Cloudflare
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            api
                              .verifyDomain(id, d.id)
                              .then(() => {
                                toast("Domain verification checked", "go");
                                load();
                              })
                              .catch((e) => setError(e.message))
                          }
                        >
                          Verify
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeDomain(d, false)}
                    >
                      Remove
                    </Button>
                  </div>
                  {pendingRemove?.id === d.id && (
                    <div className="mt-2 rounded-md border border-destructive/40 p-2 text-xs">
                      <p className="font-medium">This domain is serving live traffic:</p>
                      <ul className="mt-1 list-disc pl-5 font-mono">
                        {pendingRemove.affected.map((a) => (
                          <li key={`${a.kind}-${a.id}`}>
                            {a.kind} {a.label} ({a.id})
                          </li>
                        ))}
                      </ul>
                      <div className="mt-2 flex gap-2">
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => removeDomain(d, true)}
                        >
                          Remove anyway
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setPendingRemove(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section>
        <SectionHead icon={Link2} title="Runway site toolbar">
          Floating management overlay on your live site for signed-in team members: live stats, recent deployments, logs, redeploy, and rollback. Static deploys inject it automatically.
        </SectionHead>
        <div className="surface space-y-3 rounded-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2.5 text-[13.5px] font-medium">
              <input
                type="checkbox"
                checked={toolbarEnabled}
                disabled={savingToolbar}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setSavingToolbar(true);
                  setError("");
                  try {
                    await api.patchProject(id, { config: { site_toolbar: { enabled: next } } });
                    setToolbarEnabled(next);
                    toast(next ? "Site toolbar enabled" : "Site toolbar disabled", next ? "go" : "off");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Couldn't update site toolbar setting");
                  } finally {
                    setSavingToolbar(false);
                  }
                }}
              />
              Enable Runway site toolbar
            </label>
            {toolbarEnabled && primaryUrl && (
              <a
                href={`/api/v1/projects/${id}/site-toolbar/launch?url=${encodeURIComponent(primaryUrl)}`}
                target="_blank"
                rel="noreferrer"
              >
                <Button variant="outline" size="sm">
                  Open site with toolbar <ArrowUpRight />
                </Button>
              </a>
            )}
          </div>
          <p className="text-[12.5px] text-muted-foreground">
            For SSR or custom server apps, add this same-origin script tag to your HTML layout. Press <code className="font-mono">Alt+Shift+R</code> on any hosted page to activate or toggle it, including on custom domains.
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-control border border-border bg-sunken px-3 py-2">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[12px]">{snippet}</code>
            <CopyButton value={snippet} label="Copy site toolbar script" className="shrink-0" />
          </div>
        </div>
      </section>
    </div>
  );
}
