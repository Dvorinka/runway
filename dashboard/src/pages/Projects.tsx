import {
  api,
  type CreateProjectInput,
  type GitConnection,
  type Project,
  type Repo,
} from "@/lib/api";
import { GIT_PROVIDERS, PROVIDER_GUIDES, providerLabel, type GitProvider } from "@/lib/gitproviders";
import { Avatar, Button, ComboBox, CopyButton, EmptyState, Input, PageHeader, Segmented, Skeleton, StatusLabel } from "@/components/ui";
import { RunwayStrip } from "@/components/viz/RunwayStrip";
import type { Deployment } from "@/lib/api";
import { cn, firstLine, timeAgo } from "@/lib/utils";
import { ArrowUpRight, BookOpen, FolderPlus, GitBranch, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

type Provider = GitProvider | "upload";

interface GhInstallation {
  id: number;
  account: string;
}
interface GhRepo {
  id: number;
  full_name: string;
  default_branch: string;
}

function ConnectGuide({
  provider,
  baseUrl,
  setBaseUrl,
  workspace,
  setWorkspace,
  token,
  setToken,
  onConnect,
}: {
  provider: Exclude<GitProvider, "github">;
  baseUrl: string;
  setBaseUrl: (v: string) => void;
  workspace: string;
  setWorkspace: (v: string) => void;
  token: string;
  setToken: (v: string) => void;
  onConnect: () => void;
}) {
  const guide = PROVIDER_GUIDES[provider];
  return (
    <div className="grid grid-cols-1 gap-2.5 rounded-card border border-border bg-raised/50 p-4">
      <div className="flex items-center gap-2">
        <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
        <p className="text-[13px] font-semibold">Connect {providerLabel(provider)}</p>
        <a
          className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          href={guide.docsUrl}
          target="_blank"
          rel="noreferrer"
        >
          {guide.docsLabel}
        </a>
      </div>
      <ol className="grid grid-cols-1 gap-1 text-[13px] text-muted-foreground">
        {guide.steps.map((s, i) => (
          <li key={i} className="flex gap-2">
            <span className="font-mono text-faint">{i + 1}.</span>
            <span>{s}</span>
          </li>
        ))}
      </ol>
      {guide.workspace ? (
        <Input
          placeholder="workspace slug"
          value={workspace}
          onChange={(e) => setWorkspace(e.target.value)}
        />
      ) : (
        guide.basePlaceholder && (
          <Input placeholder={guide.basePlaceholder} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        )
      )}
      <Input
        type="password"
        autoComplete="new-password"
        placeholder={guide.tokenPlaceholder}
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      <Button type="button" variant="outline" size="sm" onClick={onConnect} disabled={!token}>
        Connect
      </Button>
    </div>
  );
}

function NewProject({ onDone }: { onDone: () => void }) {
  const nav = useNavigate();
  const [provider, setProvider] = useState<Provider>("github");
  const [connections, setConnections] = useState<GitConnection[]>([]);
  const [connId, setConnId] = useState<number | null>(null);
  const [installations, setInstallations] = useState<GhInstallation[]>([]);
  const [ghInstallUrl, setGhInstallUrl] = useState<string | null>(null);
  const [ghConfigured, setGhConfigured] = useState(true);
  const [installationId, setInstallationId] = useState<number | null>(null);
  const [repos, setRepos] = useState<(Repo | GhRepo)[]>([]);
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [name, setName] = useState("");
  const [preset, setPreset] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Git provider connection form (non-github providers).
  const [baseUrl, setBaseUrl] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [token, setToken] = useState("");

  useEffect(() => {
    setConnections([]);
    setConnId(null);
    setRepos([]);
    setRepo("");
    if (provider === "github") {
      fetch("/api/v1/github/installations", { credentials: "include" })
        .then((r) => r.json())
        .then((d) => {
          const list: GhInstallation[] = d.installations ?? [];
          setInstallations(list);
          // Preselect the authed account — the common single-installation
          // case needs no extra click; keep a prior pick if still present.
          setInstallationId((cur) =>
            list.some((i) => i.id === cur) ? cur : (list[0]?.id ?? null),
          );
          setGhInstallUrl(d.install_url ?? null);
          setGhConfigured(d.configured !== false);
        })
        .catch(() => {});
    } else if (provider !== "upload") {
      api
        .gitConnections(provider)
        .then((d) => {
          setConnections(d.connections);
          if (d.connections[0]) setConnId(d.connections[0].id);
        })
        .catch(() => {});
    }
  }, [provider]);

  useEffect(() => {
    setRepos([]);
    setRepo("");
    if (provider === "github" && installationId) {
      fetch(`/api/v1/github/installations/${installationId}/repos`, { credentials: "include" })
        .then((r) => r.json())
        .then((d) => setRepos(d.repositories ?? []))
        .catch(() => {});
    } else if (provider !== "github" && provider !== "upload" && connId) {
      api
        .gitRepos(provider, connId)
        .then((d) => setRepos(d.repositories))
        .catch((e) => setError(e.message));
    }
  }, [provider, installationId, connId]);

  async function connect() {
    setError("");
    try {
      const body: { token: string; base_url?: string; workspace?: string } = { token };
      if (provider === "bitbucket") body.workspace = workspace;
      else if (baseUrl) body.base_url = baseUrl;
      const conn = await api.gitConnect(provider, body);
      setConnections((c) => [...c, conn]);
      setConnId(conn.id);
      setToken("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "connect failed");
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const [full, br] = repo.split("|");
      const body: CreateProjectInput =
        provider === "upload"
          ? {
              name,
              // Display label only — upload projects have no remote.
              repo_full_name: name,
              branch: branch || "main",
              provider,
            }
          : {
              name: name || full.split("/").pop() || full,
              repo_full_name: full,
              branch: branch || br || "main",
              provider,
            };
      if (provider === "github") {
        const r = repos.find((x) => x.full_name === full) as GhRepo | undefined;
        body.repo_id = r ? Number(r.id) : undefined;
        body.installation_id = installationId ?? undefined;
      } else if (connId) {
        body.connection_id = connId;
      }
      if (preset) body.preset = preset;
      const p = await api.createProject(body);
      nav(`/projects/${p.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "create failed");
      setBusy(false);
    }
  }

  const step = (n: number, title: string, children: React.ReactNode) => (
    <li className="grid grid-cols-[28px_1fr] gap-x-3">
      <span className="flex h-6 w-6 items-center justify-center rounded-full border border-border bg-raised font-mono text-[11px] text-muted-foreground">
        {n}
      </span>
      <div className="min-w-0 pb-6">
        <h3 className="mb-3 text-[14px] font-semibold leading-6">{title}</h3>
        {children}
      </div>
    </li>
  );

  return (
    <section className="pop-in mb-8 rounded-panel border border-border bg-card p-5 sm:p-6" aria-label="New project">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[17px] font-semibold">New project</h2>
          <p className="mt-0.5 text-[13.5px] text-muted-foreground">
            Pick a source. Runway detects the framework and ships the first deployment.
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onDone} aria-label="Close">
          <X />
        </Button>
      </div>
      <form onSubmit={create}>
        <ol>
          {step(
            1,
            "Source",
            <div className="flex flex-wrap gap-2">
              {([...GIT_PROVIDERS, "upload"] as Provider[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={provider === p}
                  onClick={() => setProvider(p)}
                  className={cn(
                    "h-9 rounded-control border px-3.5 text-[13px] font-medium transition-colors",
                    provider === p
                      ? "border-foreground bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-rule-strong hover:text-foreground",
                  )}
                >
                  {p === "upload" ? "Upload" : providerLabel(p)}
                </button>
              ))}
            </div>,
          )}
          {step(
            2,
            provider === "upload" ? "Deploy without a remote" : "Repository",
            <div className="grid grid-cols-1 gap-3">
              {provider === "upload" ? (
                <p className="text-[13.5px] text-muted-foreground">
                  Drop files onto the project page, or run{" "}
                  <code className="rounded-[4px] bg-raised px-1.5 py-0.5 text-[12px] text-foreground">runway deploy</code>{" "}
                  from a linked directory.
                </p>
              ) : provider === "github" ? (
                <ComboBox
                  value={installationId == null ? "" : String(installationId)}
                  onChange={(v) => setInstallationId(v ? Number(v) : null)}
                  options={installations.map((i) => ({ value: String(i.id), label: i.account }))}
                  placeholder="GitHub account…"
                  searchPlaceholder="Search accounts…"
                  emptyText="No installations — install the app below"
                />
              ) : (
                connections.length > 0 && (
                  <ComboBox
                    value={connId == null ? "" : String(connId)}
                    onChange={(v) => setConnId(v ? Number(v) : null)}
                    options={connections.map((c) => ({
                      value: String(c.id),
                      label: c.username ?? c.base_url ?? `connection ${c.id}`,
                    }))}
                    placeholder="Connection…"
                    searchPlaceholder="Search connections…"
                  />
                )
              )}

              {provider === "github" && !ghConfigured && (
                <p className="rounded-card border border-hold/30 bg-hold/8 p-3 text-[13px] text-foreground">
                  This instance has no GitHub App yet. An admin can register one under{" "}
                  <Link to="/settings" className="font-medium underline underline-offset-2">
                    Settings, GitHub App
                  </Link>
                  .
                </p>
              )}
              {provider !== "github" && provider !== "upload" && connections.length === 0 && (
                <ConnectGuide
                  provider={provider}
                  baseUrl={baseUrl}
                  setBaseUrl={setBaseUrl}
                  workspace={workspace}
                  setWorkspace={setWorkspace}
                  token={token}
                  setToken={setToken}
                  onConnect={connect}
                />
              )}
              {provider !== "upload" && (
                <ComboBox
                  value={repo}
                  onChange={(v) => {
                    setRepo(v);
                    const r = repos.find((x) => x.full_name === v.split("|")[0]);
                    if (r) setBranch(r.default_branch || "main");
                  }}
                  options={repos.map((r) => ({
                    value: `${r.full_name}|${r.default_branch}`,
                    label: r.full_name,
                    hint: r.default_branch,
                  }))}
                  placeholder="Repository…"
                  searchPlaceholder="Search repositories…"
                  emptyText={installationId || connId ? "No repositories found" : "Pick an account first"}
                />
              )}
              {provider === "github" && ghConfigured && ghInstallUrl && (
                <a
                  className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
                  href={ghInstallUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Repository missing? Install the app on another account
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </div>,
          )}
          {step(
            3,
            "Settings",
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Name</span>
                <Input
                  placeholder={provider === "upload" ? "my-site" : "From the repository"}
                  aria-label="Project name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Production branch</span>
                <Input placeholder="main" aria-label="Production branch" value={branch} onChange={(e) => setBranch(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] text-muted-foreground">Preset</span>
                <Input
                  placeholder="Detect automatically"
                  aria-label="Preset"
                  value={preset}
                  onChange={(e) => setPreset(e.target.value)}
                />
              </label>
            </div>,
          )}
        </ol>
        {error && <p className="mb-3 text-[13px] text-stop">{error}</p>}
        <div className="flex items-center gap-2 border-t border-border pt-5">
          <Button
            type="submit"
            variant="brand"
            disabled={busy || (provider === "upload" ? !name.trim() : !repo)}
            data-testid="create-project"
          >
            {busy ? "Creating…" : "Create project"}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}

function hostOf(url: string) {
  return url.replace(/^https?:\/\//, "");
}

export function ProjectCard({ p, deps }: { p: Project; deps: Deployment[] }) {
  const latest = deps[0] ?? p.latest_deployment ?? null;
  const href = p.url ? (p.url.startsWith("http") ? p.url : `https://${p.url}`) : null;
  return (
    <div className="group relative flex h-full flex-col rounded-card border border-border bg-card p-4 transition-[border-color,box-shadow] hover:border-rule-strong hover:shadow-[0_1px_0_var(--rw-rule-strong)]">
      <div className="flex items-start gap-3">
        <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-9 w-9 text-[13px]" />
        <div className="min-w-0 flex-1">
          <Link to={`/projects/${p.id}`} className="block truncate text-[15px] font-semibold after:absolute after:inset-0 after:rounded-card">
            {p.name}
          </Link>
          {href ? (
            <span className="relative z-10 flex min-w-0 items-center gap-1">
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="truncate font-mono text-[12px] text-muted-foreground hover:text-foreground"
              >
                {hostOf(href)}
              </a>
            </span>
          ) : (
            <span className="text-[12px] text-faint">No URL yet</span>
          )}
        </div>
        {latest && <StatusLabel d={latest} className="shrink-0 text-[12px]" />}
      </div>
      <RunwayStrip deployments={deps.length ? deps : latest ? [latest] : []} className="mt-4" />
      <div className="mt-3 min-h-[38px]">
        {latest ? (
          <>
            <p className="truncate text-[13px]">{firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}</p>
            <p className="mt-0.5 flex items-center gap-2 font-mono text-[11.5px] text-muted-foreground">
              <GitBranch className="h-3 w-3" />
              <span className="truncate">{latest.branch}</span>
              <span className="text-faint">{latest.commit_sha.slice(0, 7)}</span>
              <span className="ml-auto shrink-0 font-sans">{timeAgo(latest.created_at)}</span>
            </p>
          </>
        ) : (
          <p className="text-[13px] text-faint">No deployments yet</p>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2 border-t border-border pt-3 text-[11.5px] text-muted-foreground">
        <span className="truncate font-mono">
          {p.repo_provider === "upload" ? "upload" : p.repo_full_name}
        </span>
        {p.preset && (
          <span className="ml-auto shrink-0 rounded-chip border border-border px-1.5 font-mono text-[10.5px]">
            {p.preset}
          </span>
        )}
      </div>
    </div>
  );
}

export default function Projects() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem("runway-projects-view") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    api.projects().then((r) => setProjects(r.projects)).catch((e) => setError(e.message));
    api
      .deploymentsIndex({ hours: 24 * 30, limit: 500 })
      .then((r) => setDeployments(r.deployments))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (searchParams.get("new")) {
      setCreating(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const byProject = useMemo(() => {
    const m = new Map<string, Deployment[]>();
    for (const d of deployments) m.set(d.project_id, [...(m.get(d.project_id) ?? []), d]);
    return m;
  }, [deployments]);

  const filtered = projects?.filter((p) => {
    const q = query.toLowerCase();
    return (
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.repo_full_name.toLowerCase().includes(q) ||
      (p.url ?? "").toLowerCase().includes(q)
    );
  });

  const setViewPersist = (v: "grid" | "list") => {
    setView(v);
    try {
      localStorage.setItem("runway-projects-view", v);
    } catch {
      // per-viewer convenience only
    }
  };

  return (
    <div className="page-enter mx-auto max-w-[1180px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Projects"
        description="Each project deploys from a repository or an upload, with its own previews and rollbacks."
        actions={
          <Button onClick={() => setCreating(true)} disabled={creating} data-testid="new-project">
            <Plus /> New project
          </Button>
        }
      />
      {creating && <NewProject onDone={() => setCreating(false)} />}
      <div className="mb-5 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by name, repository, or domain"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Segmented
          label="Layout"
          value={view}
          onChange={setViewPersist}
          options={[
            { value: "grid", label: <LayoutGrid />, title: "Grid" },
            { value: "list", label: <List />, title: "List" },
          ]}
          className="h-9"
        />
      </div>
      {error && <p className="text-[13.5px] text-stop">{error}</p>}
      {projects === null && !error && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[214px]" />
          ))}
        </div>
      )}
      {filtered !== undefined && filtered.length === 0 && !error && !creating && (
        <EmptyState
          icon={projects?.length === 0 ? FolderPlus : Search}
          title={projects?.length === 0 ? "No projects yet" : "No matching projects"}
          hint={
            projects?.length === 0
              ? "Connect a repository or upload a build to put your first site live."
              : `Nothing matches "${query}".`
          }
        >
          {projects?.length === 0 && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New project
            </Button>
          )}
        </EmptyState>
      )}
      {view === "grid" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered?.map((p) => <ProjectCard key={p.id} p={p} deps={byProject.get(p.id) ?? []} />)}
        </div>
      ) : (
        filtered &&
        filtered.length > 0 && (
          <div className="overflow-hidden rounded-card border border-border bg-card">
            <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_200px_96px] gap-4 border-b border-border bg-raised/50 px-4 py-2 text-[12px] font-medium text-muted-foreground md:grid">
              <span>Project</span>
              <span>Latest deployment</span>
              <span>Recent</span>
              <span className="text-right">Updated</span>
            </div>
            <ul className="divide-y divide-border">
              {filtered.map((p) => {
                const deps = byProject.get(p.id) ?? [];
                const latest = deps[0] ?? p.latest_deployment ?? null;
                return (
                  <li key={p.id} className="relative grid grid-cols-[1fr_auto] items-center gap-4 px-4 py-3 transition-colors hover:bg-raised/60 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_200px_96px]">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} />
                      <div className="min-w-0">
                        <Link to={`/projects/${p.id}`} className="block truncate text-[14px] font-semibold after:absolute after:inset-0">
                          {p.name}
                        </Link>
                        <div className="flex items-center gap-1 truncate font-mono text-[11.5px] text-muted-foreground">
                          {p.url ? hostOf(p.url) : p.repo_full_name}
                          {p.url && <CopyButton value={p.url} label="Copy URL" className="relative z-10 h-5 w-5" />}
                        </div>
                      </div>
                    </div>
                    <div className="hidden min-w-0 md:block">
                      {latest ? (
                        <>
                          <StatusLabel d={latest} className="text-[12.5px]" />
                          <p className="truncate text-[12px] text-muted-foreground">
                            {firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}
                          </p>
                        </>
                      ) : (
                        <span className="text-[12.5px] text-faint">No deployments</span>
                      )}
                    </div>
                    <RunwayStrip deployments={deps.length ? deps : latest ? [latest] : []} slots={10} className="hidden md:flex" />
                    <span className="text-right text-[12px] text-muted-foreground">
                      {timeAgo(latest?.created_at ?? p.created_at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      )}
    </div>
  );
}
