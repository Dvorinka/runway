import {
  api,
  type AllowlistRule,
  type ApiKey,
  type GitConnection,
  type Me,
  type NodeTlsProvision,
  type PlatformDependencies,
  type RemoteNode,
} from "@/lib/api";
import { GIT_PROVIDERS, PROVIDER_GUIDES, providerLabel } from "@/lib/gitproviders";
import { Avatar, AvatarRow, Badge, Button, Card, CardFooter, ComboBox, CopyButton, Field, Input, SectionHead, Segmented, Skeleton } from "@/components/ui";
import { Lamp } from "@/components/brand";
import { Chip, SettingsShell, type SettingsGroup } from "@/components/SettingsShell";
import { cn, fmtBytes, timeAgo } from "@/lib/utils";
import { BookOpen, KeyRound, User } from "@/components/icons";
import { AppWindow, CheckCircle2, Cloud, GitBranch, HardDrive, ListChecks, ListOrdered, RefreshCw, Server, ShieldCheck, Smartphone, Trash2 } from "@/components/icons-extra";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { prefetchRoute } from "@/lib/prefetch";

function GitProviders() {
  const [provider, setProvider] = useState("gitea");
  const [connections, setConnections] = useState<Record<string, GitConnection[]>>({});
  const [baseUrl, setBaseUrl] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    for (const p of ["gitea", "forgejo", "gitlab", "bitbucket"]) {
      api
        .gitConnections(p)
        .then((d) => setConnections((c) => ({ ...c, [p]: d.connections })))
        .catch(() => {});
    }
  }, []);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const body: { token: string; base_url?: string; workspace?: string } = { token };
      if (provider === "bitbucket") body.workspace = workspace;
      else if (baseUrl) body.base_url = baseUrl;
      const conn = await api.gitConnect(provider, body);
      setConnections((c) => ({ ...c, [provider]: [...(c[provider] ?? []), conn] }));
      setToken("");
      setBaseUrl("");
      setWorkspace("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "connect failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={GitBranch} title="Git providers">
        Tokens for Gitea, Forgejo, GitLab, and Bitbucket. GitHub uses the App installation flow.
      </SectionHead>
      <form onSubmit={connect} className="mb-3 grid grid-cols-1 sm:grid-cols-[110px_1fr_1fr_auto] gap-2">
        <ComboBox
          value={provider}
          onChange={setProvider}
          options={GIT_PROVIDERS.filter((p) => p !== "github").map((p) => ({
            value: p,
            label: providerLabel(p),
          }))}
          placeholder="Provider…"
        />
        {provider === "bitbucket" ? (
          <Input
            placeholder="workspace slug"
            value={workspace}
            onChange={(e) => setWorkspace(e.target.value)}
          />
        ) : (
          <Input
            placeholder={PROVIDER_GUIDES[provider as keyof typeof PROVIDER_GUIDES]?.basePlaceholder ?? "instance URL"}
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        )}
        <Input
          type="password"
          autoComplete="new-password"
          placeholder={
            PROVIDER_GUIDES[provider as keyof typeof PROVIDER_GUIDES]?.tokenPlaceholder ?? "access token"
          }
          value={token}
          onChange={(e) => setToken(e.target.value)}
          required
        />
        <Button type="submit" size="sm">
          Connect
        </Button>
      </form>
      {provider !== "github" && (
        <details className="mb-4 text-xs">
          <summary className="flex w-fit cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground">
            <BookOpen className="h-3.5 w-3.5" />
            How to connect {providerLabel(provider)}
          </summary>
          <ol className="mt-2 grid grid-cols-1 gap-1 text-muted-foreground">
            {PROVIDER_GUIDES[provider as keyof typeof PROVIDER_GUIDES].steps.map((s, i) => (
              <li key={i} className="flex gap-2">
                <span className="font-mono text-muted-foreground/70">{i + 1}.</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <a
            className="mt-1.5 inline-block underline-offset-2 hover:text-foreground hover:underline"
            href={PROVIDER_GUIDES[provider as keyof typeof PROVIDER_GUIDES].docsUrl}
            target="_blank"
            rel="noreferrer"
          >
            {PROVIDER_GUIDES[provider as keyof typeof PROVIDER_GUIDES].docsLabel}
          </a>
        </details>
      )}
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-1 gap-2">
        {Object.entries(connections).flatMap(([p, conns]) =>
          conns.map((c) => (
            <div
              key={`${p}:${c.id}`}
              className="flex items-center justify-between rounded-md border border-border px-3 py-2"
            >
              <div className="text-sm">
                {providerLabel(p)}
                <span className="ml-2 text-xs text-muted-foreground">
                  {c.username ?? ""} {c.base_url ?? ""}
                </span>
              </div>
            </div>
          )),
        )}
      </div>
    </Card>
  );
}

function GithubApp() {
  const [st, setSt] = useState<Awaited<ReturnType<typeof api.githubAppStatus>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.githubAppStatus().then(setSt).catch(() => {});
  }, []);

  // GitHub's app-manifest flow must leave the browser as a form POST —
  // fetch the manifest, then submit it to github.com so the app is
  // created under the user's own account. GitHub redirects back to the
  // instance callback, which lands on /settings.
  async function register() {
    setBusy(true);
    setError("");
    try {
      const data = await api.githubAppRegister();
      const form = document.createElement("form");
      form.method = "post";
      form.action = data.url;
      for (const [name, value] of [
        ["manifest", JSON.stringify(data.manifest)],
        ["state", data.state],
      ]) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.appendChild(input);
      }
      document.body.appendChild(form);
      form.submit();
    } catch (e) {
      setError(e instanceof Error ? e.message : "registration failed");
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={AppWindow} title="GitHub App">
        Powers repository browsing, push-triggered deploys, and preview URLs for GitHub projects.
      </SectionHead>
      {st === null ? (
        <Skeleton className="h-8" />
      ) : st.configured ? (
        <div className="grid grid-cols-1 gap-2">
          <div className="flex items-center gap-2">
            <Badge variant="success">configured</Badge>
            <span className="text-xs text-muted-foreground">
              via {st.source === "env" ? "environment" : "instance registration"}
            </span>
          </div>
          {st.slug && <p className="font-mono text-xs">@{st.slug}</p>}
          {st.install_url && (
            <a
              className="w-fit text-xs text-muted-foreground underline-offset-2 hover:underline"
              href={st.install_url}
              target="_blank"
              rel="noreferrer"
            >
              Install / manage the app on GitHub →
            </a>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          <Button size="sm" className="w-fit" onClick={register} disabled={busy}>
            {busy ? "Redirecting…" : "Register with GitHub"}
          </Button>
          {error && <p className="text-xs text-stop">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Creates a private GitHub App on your account with the permissions Runway needs —
            credentials are stored encrypted on this instance. The GITHUB_APP_* environment
            variables remain a manual alternative.
          </p>
        </div>
      )}
    </Card>
  );
}

const KEY_ACCESS = [
  { value: "", label: "Full access" },
  { value: "read,deploy", label: "Read and deploy" },
  { value: "read", label: "Read only" },
];

function ApiKeys() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState("");
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [projectId, setProjectId] = useState("");
  const [access, setAccess] = useState("");
  const [created, setCreated] = useState<{ id: string; token: string } | null>(null);
  const [error, setError] = useState("");

  const projectName = (pid: string) => projects.find((p) => p.id === pid)?.name ?? "one project";

  const load = () =>
    api.apiKeys().then((r) => setKeys(r.keys)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    api.projects().then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await api.createApiKey(name.trim(), projectId || undefined, access ? access.split(",") : []);
      setCreated(res);
      setName("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={KeyRound} title="API keys">
        Personal access tokens for the REST API and CLI (`runway login --key`).
      </SectionHead>
      <form onSubmit={create} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_170px_170px_auto]">
        <Input
          placeholder="Name, e.g. laptop or ci"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <ComboBox
          value={projectId}
          onChange={setProjectId}
          options={[{ value: "", label: "All projects" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]}
        />
        <ComboBox value={access} onChange={setAccess} options={KEY_ACCESS} />
        <Button type="submit" size="sm">
          Create key
        </Button>
      </form>
      {created && (
        <div className="mb-4 rounded-md border border-border bg-sunken p-3">
          <p className="mb-2 text-xs text-hold">
            This token is shown only once — store it somewhere safe.
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">
              {created.token}
            </code>
            <CopyButton value={created.token} label="Copy API key" />
          </div>
        </div>
      )}
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-1 gap-2">
        {keys.map((k) => (
          <div
            key={k.id}
            className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
          >
            <div className="min-w-0">
              <div className="truncate text-sm">
                {k.name}
                {k.status === "revoked" && (
                  <Badge variant="outline" className="ml-2 text-[10px]">
                    revoked
                  </Badge>
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                created {timeAgo(k.created_at)}
                {k.last_used_at ? `, last used ${timeAgo(k.last_used_at)}` : ", never used"}
                {(k.project_id || k.scopes.length > 0) &&
                  `. Limited to ${k.project_id ? projectName(k.project_id) : "all projects"}: ${
                    KEY_ACCESS.find((a) => a.value === k.scopes.join(","))?.label.toLowerCase() ?? k.scopes.join(", ")
                  }`}
              </div>
            </div>
            {k.status !== "revoked" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  api.revokeApiKey(k.id).then(load).catch((e) => setError(e.message))
                }
              >
                Revoke
              </Button>
            )}
          </div>
        ))}
        {keys.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No keys yet — create one to deploy from CI or drive the API.
          </p>
        )}
      </div>
    </Card>
  );
}

function Allowlist() {
  const [rules, setRules] = useState<AllowlistRule[]>([]);
  const [type, setType] = useState("email");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");

  const load = () => api.allowlist().then((r) => setRules(r.rules)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.addAllowlistRule(type, value);
      setValue("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={ShieldCheck} title="Sign-up allowlist">
        Empty list = open sign-up. Rules match emails, domains, or regex patterns.
      </SectionHead>
      <form onSubmit={add} className="mb-4 grid grid-cols-1 sm:grid-cols-[110px_1fr_auto] gap-2">
        <ComboBox
          value={type}
          onChange={setType}
          options={[
            { value: "email", label: "email" },
            { value: "domain", label: "domain" },
            { value: "pattern", label: "pattern" },
          ]}
          placeholder="type…"
        />
        <Input
          placeholder={type === "email" ? "user@example.com" : type === "domain" ? "example.com" : "^.*@acme\\.com$"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
        />
        <Button type="submit" size="sm">
          Add rule
        </Button>
      </form>
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-1 gap-2">
        {rules.map((r) => (
          <div
            key={r.id}
            className="flex items-center justify-between rounded-md border border-border px-3 py-2"
          >
            <div className="font-mono text-sm">
              <Badge variant="outline">{r.type}</Badge> <span className="ml-2">{r.value}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => api.deleteAllowlistRule(r.id).then(load).catch(() => {})}
            >
              Delete
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function JobQueue() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.adminJobs>> | null>(null);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(25);
  const [error, setError] = useState("");

  const load = (status = filter, lim = limit) =>
    api.adminJobs(status || undefined, lim).then(setData).catch((e) => setError(e.message));
  const limitRef = useRef(limit);
  limitRef.current = limit;
  useEffect(() => {
    setLimit(25);
    load(filter, 25);
    const t = setInterval(() => load(filter, limitRef.current), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const jobs = data?.jobs ?? [];
  const jobDot = (status: string) =>
    status === "failed"
      ? "bg-stop"
      : status === "running"
        ? "bg-hold animate-pulse"
        : status === "done" || status === "succeeded" || status === "completed"
          ? "bg-go"
          : "bg-faint";
  return (
    <Card className="p-5">
      <SectionHead icon={ListOrdered} title="Job queue">
        <span className="inline-flex items-center gap-1.5">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute h-full w-full animate-ping rounded-full bg-go opacity-60" />
            <span className="h-1.5 w-1.5 rounded-full bg-go" />
          </span>
          Live — background work: deploys, cleanups, tunnel syncs. Failed jobs can be retried.
        </span>
      </SectionHead>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Badge
          variant={filter === "" ? "brand" : "outline"}
          className="cursor-pointer"
          onClick={() => setFilter("")}
        >
          all
        </Badge>
        {(data?.counts ?? []).map((c) => (
          <Badge
            key={c.status}
            variant={filter === c.status ? "brand" : "outline"}
            className="cursor-pointer"
            onClick={() => setFilter(c.status === filter ? "" : c.status)}
          >
            {c.status} {c.count}
          </Badge>
        ))}
        {["done", "failed", "canceled"].includes(filter) && jobs.length > 0 && (
          <button
            className="ml-auto text-xs text-muted-foreground hover:text-destructive"
            onClick={() =>
              api
                .pruneJobs(filter)
                .then(() => load(filter, limit))
                .catch((e) => setError(e.message))
            }
          >
            Clear {filter}
          </button>
        )}
      </div>
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      {jobs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-go/30 bg-go/10">
            <CheckCircle2 className="h-5 w-5 text-go" />
          </div>
          <p className="text-xs text-muted-foreground">Queue is clear — nothing pending.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-1.5">
          {jobs.map((j) => (
            <div
              key={j.id}
              className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs ${
                j.status === "failed" ? "border-destructive/30" : "border-border"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${jobDot(j.status)}`} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-mono text-muted-foreground">#{j.id}</span>
                    <span className="font-medium">{j.kind}</span>
                    <Badge
                      variant={
                        j.status === "failed"
                          ? "destructive"
                          : j.status === "running"
                            ? "brand"
                            : j.status === "done" || j.status === "succeeded" || j.status === "completed"
                              ? "success"
                              : "outline"
                      }
                    >
                      {j.status}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-muted-foreground">
                    {timeAgo(j.updated_at)}
                    {j.attempts > 0 &&
                      ` · ${j.attempts} attempt${j.attempts === 1 ? "" : "s"}`}
                    {j.last_error && (
                      <span className="text-stop/80" title={j.last_error}>
                        {" · "}
                        {j.last_error.length > 120
                          ? `${j.last_error.slice(0, 120)}…`
                          : j.last_error}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {j.status === "failed" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => api.retryJob(j.id).then(() => load()).catch(() => {})}
                >
                  Retry
                </Button>
              )}
            </div>
          ))}
          {(() => {
            const total = filter
              ? (data?.counts.find((c) => c.status === filter)?.count ?? jobs.length)
              : (data?.counts.reduce((a, c) => a + c.count, 0) ?? jobs.length);
            return (
              <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                <span>
                  Showing {jobs.length} of {total}
                </span>
                {jobs.length < total && (
                  <button
                    className="underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => {
                      const next = Math.min(limit + 25, 200);
                      setLimit(next);
                      load(filter, next);
                    }}
                  >
                    Show more
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </Card>
  );
}

function Nodes() {
  const [nodes, setNodes] = useState<RemoteNode[]>([]);
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [bundle, setBundle] = useState<NodeTlsProvision | null>(null);
  const [install, setInstall] = useState<{ cmd: string; hours: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  const load = () => api.nodes().then((r) => setNodes(r.nodes)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    // The reconcile loop sweeps node health server-side; poll so the
    // status badge and "last seen" stay honest without a reload.
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  async function installCommand() {
    setError("");
    try {
      const t = await api.createNodeToken({ expires_hours: 24 });
      const origin = window.location.origin;
      setInstall({
        cmd: `curl -fsSL ${origin}/install-node.sh | sudo RUNWAY_URL=${origin} RUNWAY_TOKEN=${t.token} sh`,
        hours: t.expires_hours,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  async function provision(id: string) {
    setError("");
    try {
      setBundle(await api.provisionNodeTls(id));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      // New rows start life claiming "online" — probe immediately so the
      // badge never lies longer than a request round-trip.
      const created = await api.createNode({ name, host, docker_url: url });
      if (created?.id) await api.checkNode(created.id).catch(() => {});
      setName("");
      setHost("");
      setUrl("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={Server} title="Remote Docker nodes">
        Deploy projects to remote Docker daemons. Run one command on the machine — it installs
        Docker if needed, configures mTLS, and the node lands here waiting for approval.
      </SectionHead>

      <div className="mb-4 flex items-center gap-2">
        <Button size="sm" onClick={installCommand}>
          Get install command
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setManual(!manual)}>
          {manual ? "Hide manual setup" : "Manual setup"}
        </Button>
      </div>

      {install && (
        <div className="mb-4 rounded-md border border-border bg-muted/30 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium">
              Run on the node — the embedded token expires in {install.hours}h
            </p>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  navigator.clipboard.writeText(install.cmd).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                }
              >
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setInstall(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <pre className="overflow-auto rounded bg-background p-3 font-mono text-[11px] whitespace-pre-wrap">
            {install.cmd}
          </pre>
          <p className="mt-2 text-xs text-muted-foreground">
            The machine checks in and appears below as <em>waiting</em> — approve it to start
            routing deployments.
          </p>
        </div>
      )}

      {manual && (
        <form onSubmit={add} className="mb-4 grid grid-cols-1 sm:grid-cols-[1fr_1fr_1.5fr_auto] gap-2">
          <Input placeholder="name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input
            placeholder="node.example.com"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            required
          />
          <Input
            placeholder="tcp://node.example.com:2375"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <Button type="submit" size="sm">
            Add node
          </Button>
        </form>
      )}
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-1 gap-2">
        {nodes.map((n) => (
          <div
            key={n.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-border px-3 py-2"
          >
            <div className="min-w-0 text-sm">
              {n.name}
              <span className="ml-2 font-mono text-xs text-muted-foreground">
                {n.host} · {n.docker_url}
              </span>
              <span className="ml-2 text-xs text-muted-foreground">
                last seen {timeAgo(n.updated_at)}
              </span>
              {n.meta && Object.keys(n.meta).length > 0 && (
                <span className="ml-2 hidden sm:inline text-xs text-muted-foreground">
                  {[
                    n.meta.arch,
                    n.meta.docker_version && `docker ${n.meta.docker_version}`,
                    n.meta.cpus && `${n.meta.cpus} cpu`,
                    typeof n.meta.mem_bytes === "number" && fmtBytes(n.meta.mem_bytes),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {n.tls ? (
                <Badge variant="success">mTLS</Badge>
              ) : (
                n.docker_url.startsWith("tcp://") && (
                  <Badge variant="warning">plaintext</Badge>
                )
              )}
              <Badge variant={n.status === "online" ? "success" : "warning"}>{n.status}</Badge>
              {confirmDel === n.id ? (
                <>
                  <span className="text-xs text-muted-foreground">
                    {n.status === "waiting" ? "Reject" : "Delete"} {n.name}?
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    autoFocus
                    onClick={() =>
                      api
                        .deleteNode(n.id)
                        .then(load)
                        .catch(() => {})
                        .finally(() => setConfirmDel(null))
                    }
                  >
                    Confirm
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDel(null)}>
                    Cancel
                  </Button>
                </>
              ) : n.status === "waiting" ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => api.approveNode(n.id).then(load).catch(() => {})}
                  >
                    Approve
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDel(n.id)}>
                    Reject
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => api.checkNode(n.id).then(load).catch(() => {})}
                  >
                    Check
                  </Button>
                  {n.tls ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => api.clearNodeTls(n.id).then(load).catch(() => {})}
                    >
                      Clear TLS
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => provision(n.id)}>
                      mTLS
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDel(n.id)}>
                    Delete
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {bundle && (
        <div className="mt-4 rounded-md border border-border bg-muted/30 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium">
              Server material for {bundle.node.name} — shown once
            </p>
            <Button variant="ghost" size="sm" onClick={() => setBundle(null)}>
              Dismiss
            </Button>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">
            Install on the remote host, restart dockerd with the flags below, then run Check.
          </p>
          <pre className="max-h-64 overflow-auto rounded bg-background p-3 font-mono text-[11px] whitespace-pre-wrap">
            {`# /etc/docker/runway/ca.pem\n${bundle.ca_pem}\n# /etc/docker/runway/server.pem\n${bundle.server_cert_pem}\n# /etc/docker/runway/server-key.pem\n${bundle.server_key_pem}\n# dockerd flags\n--tlsverify ${Object.entries(bundle.dockerd)
              .filter(([k]) => k !== "tlsverify")
              .map(([k, v]) => `--${k}=${v}`)
              .join(" ")}`}
          </pre>
        </div>
      )}
    </Card>
  );
}

type DepFilter = "all" | "external" | "self_hosted" | "dormant";

function depStatusMeta(status: PlatformDependencies["items"][number]["status"]) {
  if (status === "unavailable") return { tone: "stop" as const, chip: "stop" as const, label: "Unavailable" };
  if (status === "dormant") return { tone: "off" as const, chip: "off" as const, label: "Dormant" };
  if (status === "overridden") return { tone: "go" as const, chip: "go" as const, label: "Overridden" };
  return { tone: "go" as const, chip: "go" as const, label: "Active" };
}

function AirspaceDependencies() {
  const [data, setData] = useState<PlatformDependencies | null>(null);
  const [filter, setFilter] = useState<DepFilter>("all");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    api
      .adminDependencies()
      .then((next) => {
        if (seq !== requestSeq.current) return;
        setData(next);
        setFetchedAt(Date.now());
      })
      .catch((e) => {
        if (seq !== requestSeq.current) return;
        setError(e instanceof Error ? e.message : "Failed to load dependencies");
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => {
      requestSeq.current++;
    };
  }, [load]);

  const items = (data?.items ?? []).filter((it) => {
    if (filter === "external")
      return (it.control === "external_saas" || it.control === "external_registry") && it.status === "active";
    if (filter === "self_hosted") return it.control === "self_hosted_third_party";
    if (filter === "dormant") return it.status === "dormant";
    return true;
  });

  const layers = Array.from(new Set(items.map((it) => it.layer)));
  const s = data?.summary;
  const totalParts = s ? Math.max(1, s.owned_count + s.self_hosted_third_party_count + s.external_active_count) : 1;
  const postgresItem = data?.items.find((it) => it.id === "postgres");
  const postgresUp = postgresItem?.status === "active";
  const dockerUp = s?.docker_ms !== null && s?.docker_ms !== undefined;

  return (
    <Card className="overflow-hidden p-0" data-testid="airspace-dependencies">
      <div className="asphalt p-5 text-[#e8ecf1]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#e8ecf1]">Airspace and dependencies</h2>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="designator text-[38px] leading-none tabular">
                {s ? `${s.self_sufficiency_pct}%` : "--"}
              </span>
              <span className="text-[13px] text-[#8d98a9]">self-controlled runtime</span>
            </div>
            <p className="mt-1 text-[12px] text-[#8d98a9]">
              Owned plus self-hosted third-party among active runtime components. Secrets are never read.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {s && (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 font-mono">
                  <Lamp tone={postgresUp ? "go" : "stop"} size={6} />
                  {postgresUp
                    ? `Postgres ${s.postgres_ms}ms`
                    : "Postgres unavailable"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 font-mono">
                  <Lamp tone={dockerUp ? "go" : "hold"} size={6} />
                  {dockerUp ? `Docker ${s.docker_ms}ms` : "Docker down"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 font-mono">
                  <Lamp tone={s.traefik_up ? "go" : "hold"} size={6} />
                  Traefik {s.traefik_up ? "up" : "unknown"}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-control border border-white/15 bg-white/[0.06] px-2.5 text-[12px] font-medium text-[#e8ecf1] transition-colors hover:bg-white/[0.12] disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "motion-safe:animate-spin")} />
              {loading ? "Probing..." : "Refresh"}
            </button>
          </div>
        </div>
        {s && (
          <div className="mt-4 space-y-2">
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.1]"
              role="img"
              aria-label={`${s.owned_count} owned, ${s.self_hosted_third_party_count} self-hosted third-party, ${s.external_active_count} external active`}
            >
              <span style={{ width: `${(s.owned_count / totalParts) * 100}%`, background: "var(--rw-go)" }} />
              <span style={{ width: `${(s.self_hosted_third_party_count / totalParts) * 100}%`, background: "var(--rw-taxi)" }} />
              <span style={{ width: `${(s.external_active_count / totalParts) * 100}%`, background: "var(--rw-hold)" }} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#a8b2c1]">
              <span>Owned: {s.owned_count}</span>
              <span>Self-hosted third-party: {s.self_hosted_third_party_count}</span>
              <span>External active: {s.external_active_count}</span>
              <span>Dormant optional: {s.external_optional_off_count}</span>
              <span>
                devpush runners remaining: {s.devpush_runners_remaining}/{s.total_runners}
              </span>
              <span>Runner overrides active: {s.overrides_active}</span>
            </div>
          </div>
        )}
      </div>
      <div className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Segmented
            label="Filter dependencies"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "external", label: "External active" },
              { value: "self_hosted", label: "Self-hosted" },
              { value: "dormant", label: "Dormant" },
            ]}
          />
          <div className="flex items-center gap-3">
            {fetchedAt && (
              <span className="hidden font-mono text-[11.5px] text-faint sm:inline">
                probed {new Date(fetchedAt).toLocaleTimeString()}
              </span>
            )}
            <Link
              to="/docs/external-dependencies"
              onPointerEnter={() => prefetchRoute("/docs")}
              className="text-[12.5px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Full dependency audit
            </Link>
          </div>
        </div>
        {error && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-stop/30 bg-stop/10 px-3 py-2">
            <span className="text-xs text-stop">{error}</span>
            <Button variant="outline" size="sm" onClick={load}>
              Retry
            </Button>
          </div>
        )}
        {!data && !error && (
          <div className="grid grid-cols-1 gap-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        )}
        {data && (
          <>
            {layers.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted-foreground">No items match this filter.</p>
            ) : (
              <div className="space-y-5">
                {layers.map((layer) => (
                  <div key={layer}>
                    <h3 className="mb-2 text-[12.5px] font-semibold text-foreground">{layer}</h3>
                    <div className="divide-y divide-border rounded-card border border-border">
                      {items
                        .filter((it) => it.layer === layer)
                        .map((it) => {
                          const meta = depStatusMeta(it.status);
                          return (
                            <div
                              key={it.id}
                              className="grid grid-cols-1 gap-1.5 px-3.5 py-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-3"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                                  <Lamp tone={meta.tone} size={6} />
                                  <span className="break-words">{it.name}</span>
                                </div>
                                <p className="mt-0.5 break-words text-[12px] text-muted-foreground">{it.note}</p>
                              </div>
                              <div className="min-w-0">
                                <code className="block break-all font-mono text-[11.5px] text-foreground">{it.target}</code>
                                <span className="mt-0.5 block break-words text-[11.5px] text-faint">
                                  Exit: {it.replacement}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center">
                                <Chip tone={meta.chip}>{meta.label}</Chip>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function System() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.adminSystem>> | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.adminSystem().then(setData).catch((e) => setError(e.message));
  }, []);

  const rows: [string, string][] = data
    ? [
        ["Images", `${data.images.count} · ${fmtBytes(data.images.size)}`],
        ["Containers", `${data.containers.count} · ${fmtBytes(data.containers.size)}`],
        ["Volumes", `${data.volumes.count} · ${fmtBytes(data.volumes.size)}`],
        ["Build cache", `${data.build_cache.count} · ${fmtBytes(data.build_cache.size)}`],
      ]
    : [];

  return (
    <Card className="p-5">
      <SectionHead icon={HardDrive} title="Docker disk usage">
        Host-node footprint from <code className="font-mono">docker system df</code> — runner
        images and build cache accumulate with every deploy.
      </SectionHead>
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}
      {data === null && !error && <Skeleton className="h-24" />}
      {data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {rows.map(([label, value]) => (
            <div key={label} className="rounded-md border border-border p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {label}
              </div>
              <div className="mt-1 font-mono text-sm">{value}</div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function msgOf(err: unknown, fallback = "failed") {
  return err instanceof Error ? err.message : fallback;
}

function Profile({ me }: { me: Me }) {
  const [name, setName] = useState(me.name ?? "");
  const [username, setUsername] = useState(me.username);
  const [email, setEmail] = useState(me.email);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const dirty = name !== (me.name ?? "") || username !== me.username || email !== me.email;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.updateMe({ name, username, email });
      setMsg("Saved.");
    } catch (e) {
      setErr(msgOf(e));
    }
  }

  return (
    <Card className="p-5" data-testid="profile">
      <SectionHead icon={User} title="Profile">
        How you appear to your teams, and the address Runway writes to.
      </SectionHead>
      <AvatarRow kind="user" id={me.id} name={me.name ?? me.username} hasAvatar={me.has_avatar} onChanged={() => location.reload()} />
      <form onSubmit={save}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Display name">
            <Input placeholder="Ada Lovelace" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Display name" />
          </Field>
          <Field label="Username">
            <Input placeholder="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required aria-label="Username" />
          </Field>
          <Field
            label="Email"
            className="sm:col-span-2"
            hint={me.email_verified === false && me.email === email ? "Not verified yet. Notifications wait until it is." : undefined}
          >
            <div className="flex gap-2">
              <Input type="email" placeholder="you@example.com" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email" />
              {me.email_verified === false && me.email === email && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0"
                  onClick={async () => {
                    try {
                      await api.emailResend();
                      setMsg("Verification email sent.");
                    } catch (e) {
                      setErr(msgOf(e));
                    }
                  }}
                >
                  Send verification
                </Button>
              )}
            </div>
          </Field>
        </div>
        <CardFooter>
          {msg && <span className="text-[12.5px] text-go">{msg}</span>}
          {err && <span className="text-[12.5px] text-stop">{err}</span>}
          <Button type="submit" size="sm" disabled={!dirty}>
            Save
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function Password({ me }: { me: Me }) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    try {
      await api.changePassword(cur, next);
      setMsg("Password changed.");
      setCur("");
      setNext("");
    } catch (e) {
      setErr(msgOf(e));
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={KeyRound} title="Password">
        Used with your email to sign in to the dashboard.
      </SectionHead>
      <form onSubmit={save}>
        <input type="hidden" autoComplete="username" value={me.email} readOnly />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required aria-label="Current password" />
          </Field>
          <Field label="New password">
            <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required aria-label="New password" />
          </Field>
        </div>
        <CardFooter>
          {msg && <span className="text-[12.5px] text-go">{msg}</span>}
          {err && <span className="text-[12.5px] text-stop">{err}</span>}
          <Button type="submit" size="sm" disabled={!cur || !next}>
            Change password
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function DeleteAccount() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [confirming, setConfirming] = useState(false);

  async function destroy(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      await api.deleteMe(pw);
      location.href = "/login";
    } catch (e) {
      setErr(msgOf(e));
    }
  }

  return (
    <Card className="surface-danger p-5">
      <SectionHead icon={Trash2} title="Delete account" danger>
        Marks the account deleted and signs you out. Projects and teams stay with their teams.
      </SectionHead>
      {confirming ? (
        <form onSubmit={destroy} className="flex flex-wrap items-center gap-2">
          <Input
            type="password"
            autoComplete="current-password"
            placeholder="Confirm with your password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            required
            className="max-w-xs"
            autoFocus
          />
          <Button type="submit" variant="destructive" size="sm">
            Delete account
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          {err && <span className="text-[12.5px] text-stop">{err}</span>}
        </form>
      ) : (
        <Button variant="outline" size="sm" className="text-stop" onClick={() => setConfirming(true)}>
          Delete account…
        </Button>
      )}
    </Card>
  );
}

function TwoFactor({ enabled: initiallyEnabled }: { enabled: boolean }) {
  const [enabled, setEnabled] = useState(initiallyEnabled);
  const [phase, setPhase] = useState<"idle" | "enroll" | "codes" | "disable">("idle");
  const [secret, setSecret] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function enroll() {
    setError("");
    try {
      const res = await api.totpEnroll();
      setSecret(res.secret);
      const qrcode = await import("qrcode");
      setQrUrl(await qrcode.toDataURL(res.otpauth_url, { margin: 1, width: 180 }));
      setPhase("enroll");
    } catch (e) {
      setError(e instanceof Error ? e.message : "enroll failed");
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await api.totpVerify(code);
      setCodes(res.recovery_codes);
      setCode("");
      setPhase("codes");
      setEnabled(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "invalid code");
    }
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.totpDisable(password);
      setPassword("");
      setPhase("idle");
      setEnabled(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "invalid password");
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-2">
        <SectionHead icon={Smartphone} title="Two-factor authentication">
          TOTP via any authenticator app — sign-in asks for a 6-digit code after
          your password. Recovery codes are shown once at setup.
        </SectionHead>
        {enabled && <Badge variant="success">on</Badge>}
      </div>

      {phase === "idle" &&
        (enabled ? (
          <Button variant="outline" size="sm" onClick={() => setPhase("disable")}>
            Disable…
          </Button>
        ) : (
          <Button size="sm" onClick={enroll}>
            Set up two-factor
          </Button>
        ))}

      {phase === "enroll" && (
        <form onSubmit={verify} className="grid grid-cols-1 gap-3">
          <div className="flex items-start gap-4">
            {qrUrl && (
              <img src={qrUrl} alt="TOTP QR code" className="rounded-md border border-border" />
            )}
            <div className="text-xs text-muted-foreground">
              <p className="mb-2">Scan with your authenticator app, or enter manually:</p>
              <code className="block break-all rounded-md border border-border bg-sunken p-2 font-mono">
                {secret}
              </code>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Input
              placeholder="6-digit code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              required
              className="w-36 font-mono"
            />
            <Button type="submit" size="sm">
              Enable
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {phase === "codes" && (
        <div className="grid grid-cols-1 gap-3">
          <p className="text-xs text-hold">
            Save these recovery codes — each works once in place of an
            authenticator code. They are shown only now.
          </p>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-sunken p-3 font-mono text-xs sm:grid-cols-4">
            {codes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <div>
            <Button size="sm" onClick={() => setPhase("idle")}>
              Done
            </Button>
          </div>
        </div>
      )}

      {phase === "disable" && (
        <form onSubmit={disable} className="flex items-center gap-2">
          <Input
            type="password"
            autoComplete="current-password"
            placeholder="confirm with your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="max-w-xs"
          />
          <Button type="submit" variant="destructive" size="sm">
            Disable 2FA
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setPhase("idle")}>
            Cancel
          </Button>
        </form>
      )}
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </Card>
  );
}

/** Who is signed in, and how well the account is protected. */
function ProfileHeader({ me }: { me: Me }) {
  const name = me.name ?? me.username;
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="surface relative mb-10 overflow-hidden rounded-panel" data-testid="settings-header">
      <div className="plate absolute inset-y-0 right-0 hidden w-[46%] opacity-70 [mask-image:linear-gradient(to_left,black,transparent)] sm:block" aria-hidden />
      <div className="relative flex flex-wrap items-center gap-x-5 gap-y-4 p-5 sm:p-6">
        <Avatar kind="user" id={me.id} name={name} hasAvatar={me.has_avatar} className="h-16 w-16 text-[22px] ring-4 ring-card" />
        <div className="min-w-0 flex-1">
          <h1 className="title-condensed truncate text-[28px] leading-[1.05]">{name}</h1>
          <p className="mt-1 flex flex-wrap gap-x-3 text-[13.5px] text-muted-foreground">
            <span className="font-mono text-[12.5px] leading-[1.6]">@{me.username}</span>
            <span className="truncate">{me.email}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => jump("account-security")} className="rounded-full transition-opacity hover:opacity-80">
            <Chip tone={me.totp_enabled ? "go" : "hold"}>{me.totp_enabled ? "Two-factor on" : "Two-factor off"}</Chip>
          </button>
          {me.email_verified !== undefined && (
            <button type="button" onClick={() => jump("account-profile")} className="rounded-full transition-opacity hover:opacity-80">
              <Chip tone={me.email_verified ? "go" : "hold"}>{me.email_verified ? "Email verified" : "Email not verified"}</Chip>
            </button>
          )}
          {me.id === 1 && <Chip tone="go">Instance admin</Chip>}
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage({ me }: { me: Me }) {
  const admin = me.id === 1;
  const groups: SettingsGroup[] = [
    { id: "profile", title: "Profile", icon: User, bare: true, body: <Profile me={me} /> },
    {
      id: "security",
      title: "Security",
      icon: ShieldCheck,
      hint: "Sign-in protection for this account.",
      body: (
        <>
          <Password me={me} />
          <TwoFactor enabled={!!me.totp_enabled} />
        </>
      ),
    },
    { id: "keys", title: "API keys", icon: KeyRound, bare: true, body: <ApiKeys /> },
    { id: "git", title: "Git providers", icon: GitBranch, bare: true, body: <GitProviders /> },
  ];
  if (admin)
    groups.push(
      { id: "github", title: "GitHub App", icon: AppWindow, section: "Instance", bare: true, body: <GithubApp /> },
      { id: "allowlist", title: "Sign-up allowlist", icon: ListChecks, bare: true, body: <Allowlist /> },
      { id: "jobs", title: "Job queue", icon: ListOrdered, bare: true, body: <JobQueue /> },
      { id: "nodes", title: "Nodes", icon: Server, bare: true, body: <Nodes /> },
      { id: "dependencies", title: "Airspace & deps", icon: Cloud, bare: true, body: <AirspaceDependencies /> },
      { id: "system", title: "System", icon: HardDrive, bare: true, body: <System /> },
    );
  groups.push({ id: "danger", title: "Delete account", icon: Trash2, danger: true, bare: true, body: <DeleteAccount /> });

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      <ProfileHeader me={me} />
      <SettingsShell groups={groups} prefix="account" />
    </div>
  );
}
