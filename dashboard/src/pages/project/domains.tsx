import { api, type Deployment, type Domain } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { Lamp } from "@/components/brand";
import { Chip } from "@/components/SettingsShell";
import { toast } from "@/components/Toast";
import { Badge, Button, CopyButton, EmptyState, Input, SectionHead } from "@/components/ui";
import { Globe, Link2 } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Domains({ id, deps: parentDeps }: { id: string; deps?: Deployment[] | null }) {
  const [domains, setDomains] = useState<Domain[]>([]);
  const { data: fetchedDeps } = useCached(
    parentDeps === undefined ? `/api/v1/projects/${id}/deployments` : null,
    () => api.deployments(id),
    { ttl: 10_000 },
  );
  const deps = parentDeps !== undefined ? (parentDeps ?? []) : (fetchedDeps?.deployments ?? []);
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState("");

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
                    href={`https://${a.host}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate font-mono text-[13px] hover:text-foreground hover:underline"
                  >
                    {a.host}
                  </a>
                </div>
                <CopyButton value={`https://${a.host}`} label={`Copy ${a.label.toLowerCase()} URL`} />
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
            {domains.map((d) => {
              const active = d.status === "active";
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Lamp tone={active ? "go" : "hold"} size={7} />
                    <span className="truncate font-mono text-[13.5px] font-medium">{d.hostname}</span>
                    <CopyButton value={`https://${d.hostname}`} label="Copy domain URL" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={active ? "go" : "hold"}>{active ? "Active" : d.status}</Chip>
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
                      onClick={() =>
                        api
                          .deleteDomain(id, d.id)
                          .then(() => {
                            toast("Domain removed", "off");
                            load();
                          })
                          .catch(() => {})
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
