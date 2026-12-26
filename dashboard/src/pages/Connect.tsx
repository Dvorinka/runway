import { api, type ApiKey, type Project } from "@/lib/api";
import { MCP_CLIENTS, mcpConfig, TOKEN_PLACEHOLDER, type McpClient } from "@/lib/connect";
import { Badge, Button, Card, ComboBox, CopyButton, EmptyState, Input, Page, PageHeader, SectionHead, Skeleton } from "@/components/ui";
import { KeyRound, Plus } from "@/components/icons";
import { cn, timeAgo } from "@/lib/utils";
import { useEffect, useState } from "react";

const WRITE_SCOPES: { id: "deploy" | "env" | "manage"; label: string; hint: string }[] = [
  { id: "deploy", label: "deploy", hint: "trigger, redeploy, cancel, rollback, promote" },
  { id: "env", label: "env", hint: "read and write environment variables" },
  { id: "manage", label: "manage", hint: "domains, cron, redirects, hooks, services" },
];

function scopeLabel(scopes: string[]) {
  if (scopes.length === 0) return "full access";
  return scopes.join(", ");
}

export default function ConnectPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [scopes, setScopes] = useState<Record<string, boolean>>({});
  const [created, setCreated] = useState<{ id: string; token: string; name: string } | null>(null);
  const [client, setClient] = useState<McpClient>("claude");
  const [error, setError] = useState("");

  const load = () => {
    setLoading(true);
    api
      .apiKeys()
      .then((r) => setKeys(r.keys))
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load keys"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    api
      .projects()
      .then((r) => setProjects(r.projects))
      .catch(() => setProjects([]));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Name the key so you can recognise it later.");
      return;
    }
    const chosen = ["read", ...WRITE_SCOPES.filter((s) => scopes[s.id]).map((s) => s.id)];
    try {
      const res = await api.createApiKey(name.trim(), projectId || undefined, chosen);
      setCreated({ id: res.id, token: res.token, name: name.trim() });
      setName("");
      setScopes({});
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to create key");
    }
  }

  const server = typeof window === "undefined" ? "https://runway.example.com" : window.location.origin;
  const config = mcpConfig(client, server, created?.token ?? TOKEN_PLACEHOLDER);
  const projectName = (pid: string | null) => projects.find((p) => p.id === pid)?.name ?? pid ?? "All projects";

  return (
    <Page>
      <PageHeader
        title="Connect"
        description="Give a terminal or an agent a scoped key, copy the MCP config for your client, and see when an agent last connected."
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 space-y-5">
          <Card className="p-5">
            <SectionHead title="Create a key">
              Every key starts read-only. Add deploy, env or manage only when the agent needs to write.
            </SectionHead>
            <form onSubmit={create} className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">
                <Input
                  placeholder="Key name, e.g. claude-code"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-label="Key name"
                  required
                />
                <ComboBox
                  value={projectId}
                  onChange={setProjectId}
                  options={[
                    { value: "", label: "All projects" },
                    ...projects.map((p) => ({ value: p.id, label: p.name })),
                  ]}
                  placeholder="All projects"
                />
              </div>
              <fieldset className="rounded-control bg-sunken px-3.5 py-3">
                <legend className="sr-only">Scopes</legend>
                <div className="flex flex-col gap-2.5">
                  <label className="flex items-start gap-2.5 text-[13px]">
                    <input type="checkbox" checked disabled className="mt-0.5 h-4 w-4" aria-label="read scope always enabled" />
                    <span>
                      <span className="font-medium">read</span>
                      <span className="text-muted-foreground"> (always on)</span>
                      <span className="block text-[12px] text-muted-foreground">projects, deployments, logs, domains, usage and audit</span>
                    </span>
                  </label>
                  {WRITE_SCOPES.map((s) => (
                    <label key={s.id} className="flex cursor-pointer items-start gap-2.5 text-[13px]">
                      <input
                        type="checkbox"
                        checked={!!scopes[s.id]}
                        onChange={(e) => setScopes((cur) => ({ ...cur, [s.id]: e.target.checked }))}
                        className="mt-0.5 h-4 w-4"
                      />
                      <span>
                        <span className="font-medium">{s.label}</span>
                        <span className="block text-[12px] text-muted-foreground">{s.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {error && (
                <p role="alert" className="text-[12.5px] text-stop">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" size="sm">
                  <Plus /> Create key
                </Button>
                <span className="text-[12px] text-muted-foreground">The token is shown once.</span>
              </div>
            </form>
            {created && (
              <div className="mt-4 rounded-control bg-sunken p-3.5">
                <p className="mb-2 text-[12.5px] text-hold">
                  {created.name} is ready. Copy the token now; it will not be shown again.
                </p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground">{created.token}</code>
                  <CopyButton value={created.token} label="Copy API key" />
                </div>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <SectionHead
              title="Agents"
              action={
                <Button variant="ghost" size="sm" onClick={load}>
                  Refresh
                </Button>
              }
            >
              Keys on this account and when each agent last connected over MCP.
            </SectionHead>
            {loading ? (
              <div className="space-y-2" aria-label="Loading keys">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : keys.length === 0 ? (
              <EmptyState icon={KeyRound} title="No keys yet" hint="Create one above, then add it to your MCP client config." />
            ) : (
              <ul className="-mx-5 -mb-5 divide-y divide-border border-t border-border">
                {keys.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                        <span className="truncate">{k.name}</span>
                        <Badge variant={k.status === "active" ? "secondary" : "outline"}>{k.status}</Badge>
                        <Badge variant="outline">{scopeLabel(k.scopes)}</Badge>
                        {k.project_id && <Badge variant="outline">{projectName(k.project_id)}</Badge>}
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                        {k.last_connected_at ? (
                          <>
                            Last connected <span title={k.last_connected_at}>{timeAgo(k.last_connected_at)}</span>
                          </>
                        ) : (
                          "Never connected"
                        )}
                        {k.last_used_at ? `, last used ${timeAgo(k.last_used_at)}` : ""}
                      </p>
                    </div>
                    {k.status === "active" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          api
                            .revokeApiKey(k.id)
                            .then(load)
                            .catch((e) => setError(e instanceof Error ? e.message : "failed to revoke"))
                        }
                      >
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="min-w-0 p-5">
          <SectionHead
            title="Client config"
            action={<CopyButton value={config.code} label="Copy MCP config" />}
          >
            Paste into {config.file} on the machine running the client. The MCP server reads the Runway API with this key's scopes.
          </SectionHead>
          <div role="tablist" aria-label="MCP client" className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1 no-scrollbar">
            {MCP_CLIENTS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={client === c.id}
                onClick={() => setClient(c.id)}
                className={cn(
                  "flex h-8 shrink-0 items-center rounded-control px-3 text-[12.5px] transition-colors focus-visible:ring-2 focus-visible:ring-brand/60",
                  client === c.id
                    ? "bg-primary font-medium text-primary-foreground"
                    : "bg-raised text-muted-foreground hover:text-foreground",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[12px] text-muted-foreground">{config.file}</span>
            {created ? (
              <span className="shrink-0 font-mono text-[11.5px] text-go">using {created.name}</span>
            ) : (
              <span className="shrink-0 text-[11.5px] text-muted-foreground">token placeholder</span>
            )}
          </div>
          <pre
            tabIndex={0}
            role="region"
            aria-label={`${config.file} configuration`}
            className="max-h-[430px] min-w-0 overflow-auto rounded-control bg-sunken p-3.5 font-mono text-[12px] leading-[1.65] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
          >
            <code>{config.code}</code>
          </pre>
          <p className="mt-3 text-[12.5px] text-muted-foreground">
            The token is passed through the environment, never as a command argument. Streamable HTTP is also available at{" "}
            <code className="font-mono text-[12px] text-foreground">/api/mcp</code> with the same key. Prefer the terminal? Run{" "}
            <code className="font-mono text-[12px] text-foreground">runway mcp install claude</code>.
          </p>
        </Card>
      </div>
    </Page>
  );
}
