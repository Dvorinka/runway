import { useTowerData } from "@/lib/tower";
import { useCached } from "@/lib/cache";
import { prefetchRoute } from "@/lib/prefetch";
import {
  api,
  type CreateProjectInput,
  type Deployment,
  type GitConnection,
  type Project,
  type Repo,
} from "@/lib/api";
import { GIT_PROVIDERS, PROVIDER_GUIDES, providerLabel, type GitProvider } from "@/lib/gitproviders";
import { Avatar, Button, ComboBox, EmptyState, Input, Page, PageHeader, Segmented, Skeleton, StatusLabel, deployTone, isFailed, isRunning } from "@/components/ui";
import { HistoryBars } from "@/components/viz/HistoryBars";
import { FailedCard, ProjectCard, hostOf } from "@/components/ProjectCard";
import { cn, firstLine, timeAgo } from "@/lib/utils";
import { ArrowUpRight, BookOpen, Plus, Search, X } from "@/components/icons";
import { FolderPlus, LayoutGrid, List } from "@/components/icons-extra";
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

  const step = (title: string, children: React.ReactNode) => (
    <li className="grid gap-x-8 gap-y-3 border-b border-border py-6 first:pt-0 sm:grid-cols-[150px_1fr]">
      <h2 className="text-[14px] font-semibold leading-9">{title}</h2>
      <div className="min-w-0">{children}</div>
    </li>
  );

  return (
    <section aria-label="New project">
      <PageHeader
        title="New project"
        description="Pick a source. Runway detects the framework and ships the first deployment."
        actions={
          <Button type="button" variant="ghost" size="icon" onClick={onDone} aria-label="Close">
            <X />
          </Button>
        }
      />
      <form onSubmit={create}>
        <ol>
          {step(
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
                  emptyText="No installations. Install the app below"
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
        <div className="flex items-center gap-2 pt-6">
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

/** Environments whose newest deployment failed, or stopped serving. */
function needsLook(deployments: Deployment[]) {
  const seen = new Set<string>();
  return deployments.filter((d) => {
    const key = `${d.project_id}:${d.environment_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return isFailed(d) || (d.conclusion === "succeeded" && deployTone(d) !== "go" && deployTone(d) !== "off");
  });
}

/** Failures stand in the same grid as the projects, ahead of them. */
function Attention({ items }: { items: Deployment[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs a look" className="contents" data-testid="attention">
      {items.slice(0, 4).map((d) => (
        <FailedCard key={d.id} d={d} />
      ))}
      {items.length > 4 && (
        <Link
          to="/deployments?status=failed"
          className="col-span-full text-[13.5px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
        >
          {items.length - 4} more need a look
        </Link>
      )}
    </section>
  );
}

const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,0.9fr)_104px]";

function ProjectRow({ p, deps }: { p: Project; deps: Deployment[] }) {
  const latest = deps[0] ?? p.latest_deployment ?? null;
  const url = p.primary_url ?? p.url;
  return (
    <li
      className={cn(ROW, "relative border-b border-border px-1 py-3.5 transition-colors hover:bg-raised/60 sm:px-3")}
      data-testid="project-row"
      onPointerEnter={() => prefetchRoute(`/projects/${p.id}`)}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-8 w-8 text-[15px]" />
        <div className="min-w-0">
          <Link to={`/projects/${p.id}`} className="block truncate text-[14.5px] font-semibold after:absolute after:inset-0">
            {p.name}
          </Link>
          {url ? (
            <a
              href={url.startsWith("http") ? url : `https://${url}`}
              target="_blank"
              rel="noreferrer"
              className="relative z-10 block truncate text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            >
              {hostOf(url)}
            </a>
          ) : (
            <span className="block truncate text-[13px] text-muted-foreground">{p.repo_full_name}</span>
          )}
        </div>
      </div>
      <div className={"hidden min-w-0 md:block"}>
        {latest ? (
          <>
            <Link
              to={`/deployments/${latest.id}`}
              onPointerEnter={() => prefetchRoute(`/deployments/${latest.id}`)}
              className="relative z-10 block truncate text-[14px] underline-offset-2 hover:underline"
            >
              {firstLine(latest.commit_meta?.message) || latest.commit_sha.slice(0, 7)}
            </Link>
            <p className="truncate text-[13px] text-muted-foreground">
              {timeAgo(latest.created_at)} on {latest.branch}
            </p>
          </>
        ) : (
          <span className="text-[13px] text-faint">No deployments yet</span>
        )}
      </div>
      <HistoryBars deployments={deps.length ? deps : latest ? [latest] : []} slots={28} className="hidden md:flex" />
      <div className="justify-self-end md:justify-self-start">{latest && <StatusLabel d={latest} />}</div>
    </li>
  );
}

function HomeSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
      <Skeleton className="h-[262px] rounded-panel xl:col-span-2" />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[158px] rounded-panel" />
      ))}
    </div>
  );
}

export default function Projects() {
  const { projects, deployments: towerDeps } = useTowerData();
  const { data: monthDeps, error: depsErr } = useCached(
    "/api/v1/deployments?limit=500&hours=720",
    () => api.deploymentsIndex({ hours: 24 * 30, limit: 500 }),
    { ttl: 20_000 },
  );
  // The tower polls while something deploys; the month only adds history.
  const deployments = useMemo(() => {
    const fresh = towerDeps ?? [];
    const ids = new Set(fresh.map((d) => d.id));
    return [...fresh, ...(monthDeps?.deployments ?? []).filter((d) => !ids.has(d.id))];
  }, [towerDeps, monthDeps]);
  const error = depsErr ? depsErr.message : "";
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
    if (searchParams.get("new")) {
      setCreating(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const byProject = useMemo(() => {
    const m = new Map<string, Deployment[]>();
    for (const d of deployments) {
      const list = m.get(d.project_id);
      if (list) list.push(d);
      else m.set(d.project_id, [d]);
    }
    return m;
  }, [deployments]);
  const attention = useMemo(() => needsLook(towerDeps ?? []), [towerDeps]);

  // What is deploying comes first, then by newest deployment.
  const activity = (p: Project) => {
    const d = byProject.get(p.id)?.[0] ?? p.latest_deployment;
    return d ? new Date(d.created_at).getTime() * (isRunning(d.status, d.conclusion) ? 2 : 1) : 0;
  };
  const filtered = projects?.filter((p) => {
    const q = query.toLowerCase();
    return (
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.repo_full_name.toLowerCase().includes(q) ||
      (p.primary_url ?? p.url ?? "").toLowerCase().includes(q)
    );
  }).sort((a, b) => activity(b) - activity(a));
  // The wide card is what is deploying now, or what moved last.
  const lead = query ? undefined : filtered?.[0];

  const setViewPersist = (v: "grid" | "list") => {
    setView(v);
    try {
      localStorage.setItem("runway-projects-view", v);
    } catch {
      // per-viewer convenience only
    }
  };

  if (creating) {
    return (
      <Page className="max-w-[760px]">
        <NewProject onDone={() => setCreating(false)} />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Projects"
        actions={
          <>
            {projects && projects.length > 0 && (
              <>
                <div className="relative w-full sm:w-60">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder="Search projects"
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
                    { value: "list", label: <List />, title: "List" },
                    { value: "grid", label: <LayoutGrid />, title: "Grid" },
                  ]}
                />
              </>
            )}
            <Button variant="brand" onClick={() => setCreating(true)} data-testid="new-project">
              <Plus /> New project
            </Button>
          </>
        }
      />
      {error && <p className="mb-4 text-[13.5px] text-stop">{error}</p>}
      {projects === null && !error && <HomeSkeleton />}
      {filtered !== undefined && filtered.length === 0 && !error && (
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
      {filtered &&
        filtered.length > 0 &&
        (view === "grid" ? (
          <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2" data-testid="project-grid">
            {lead && (
              <div className="xl:col-span-2">
                <ProjectCard p={lead} deps={byProject.get(lead.id) ?? []} lead />
              </div>
            )}
            {!query && <Attention items={attention} />}
            {filtered
              .filter((p) => p !== lead)
              .map((p) => (
                <ProjectCard key={p.id} p={p} deps={byProject.get(p.id) ?? []} />
              ))}
          </div>
        ) : (
          <>
            {!query && attention.length > 0 && (
              <div className="mb-6 grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                <Attention items={attention} />
              </div>
            )}
            <div className={cn(ROW, "border-b border-rule-strong px-1 pb-2 text-[13px] text-muted-foreground max-md:hidden sm:px-3")} aria-hidden>
              <span>Project</span>
              <span>Latest deployment</span>
              <span>Recent deployments</span>
              <span>Status</span>
            </div>
            <ul className="max-md:border-t max-md:border-border">
              {filtered.map((p) => (
                <ProjectRow key={p.id} p={p} deps={byProject.get(p.id) ?? []} />
              ))}
            </ul>
          </>
        ))}
    </Page>
  );
}
