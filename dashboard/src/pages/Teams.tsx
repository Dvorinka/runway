import { api, type Deployment, type Project, type Team } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { prefetchRoute } from "@/lib/prefetch";
import { Lamp } from "@/components/brand";
import { Avatar, Button, EmptyState, Input, PageHeader, Skeleton, deployTone, isRunning } from "@/components/ui";
import { Chip } from "@/components/SettingsShell";
import { toast } from "@/components/Toast";
import { ChevronRight, Plus, Users } from "@/components/icons";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const ROLE = { owner: ["intent", "Owner"], admin: ["go", "Admin"] } as const;

function TeamCard({ t, projects, light }: { t: Team; projects: Project[]; light: Map<string, Deployment> }) {
  const [tone, label] = ROLE[t.role as keyof typeof ROLE] ?? ["off", "Member"];
  const deploying = projects.filter((p) => {
    const d = light.get(p.id);
    return d && isRunning(d.status, d.conclusion);
  }).length;
  const ready = projects.filter((p) => {
    const d = light.get(p.id);
    return d && deployTone(d) === "go";
  }).length;

  return (
    <Link
      to={`/teams/${t.id}`}
      onPointerEnter={() => prefetchRoute(`/teams/${t.id}`)}
      className="surface surface-lift group flex flex-col rounded-panel p-5 outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
      data-testid="team-card"
    >
      <div className="flex items-start justify-between gap-3">
        {t.has_avatar ? (
          <Avatar kind="team" id={t.id} name={t.name} hasAvatar className="h-11 w-11 rounded-[12px] text-[15px]" />
        ) : (
          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-border bg-gradient-to-br from-raised to-sunken text-[16px] font-semibold text-foreground shadow-card">
            {t.name.charAt(0).toUpperCase()}
          </div>
        )}
        <Chip tone={tone}>{label}</Chip>
      </div>
      <div className="mt-4 min-w-0">
        <div className="truncate text-[15.5px] font-semibold">{t.name}</div>
        {t.slug && <div className="truncate font-mono text-[12px] text-muted-foreground">{t.slug}</div>}
      </div>
      <div className="mt-5 flex items-center justify-between border-t border-border pt-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {projects.length > 0 && (
            <span className="flex shrink-0 -space-x-1.5">
              {projects.slice(0, 4).map((p) => (
                <Avatar key={p.id} kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 rounded-[6px] text-[10px] ring-2 ring-card" />
              ))}
            </span>
          )}
          <span className="truncate text-[12.5px] text-muted-foreground">
            {projects.length === 0 ? "No projects yet" : `${projects.length} ${projects.length === 1 ? "project" : "projects"}`}
          </span>
          {deploying > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-brand-ink">
              <Lamp tone="intent" size={6} pulse />
              {deploying} rolling
            </span>
          ) : ready > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Lamp tone="go" size={6} />
              {ready} ready
            </span>
          ) : null}
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
      </div>
    </Link>
  );
}

export default function TeamsPage() {
  const { projects: towerProjects, light } = useTowerData();
  const projects = towerProjects ?? [];
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .teams()
      .then((r) => setTeams(r.teams))
      .catch((e) => {
        setTeams([]);
        setError(e.message);
      });
  useEffect(() => {
    load();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.createTeam(name);
      setName("");
      toast("Team created", "go");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Teams"
        description="Projects belong to a team. Members share its storage, Cloudflare account and webhooks."
        actions={
          <form onSubmit={create} className="flex min-w-0 gap-2">
            <Input
              placeholder="New team name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              disabled={busy}
              className="w-[200px]"
            />
            <Button type="submit" size="sm" className="h-9 shrink-0" disabled={busy || !name.trim()}>
              <Plus className="h-4 w-4" />
              {busy ? "Creating…" : "Create team"}
            </Button>
          </form>
        }
      />
      {error && <p className="mb-4 text-[13px] text-stop">{error}</p>}
      {teams === null ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[188px] rounded-panel" />
          ))}
        </div>
      ) : teams.length === 0 ? (
        <EmptyState icon={Users} title="No teams yet" hint="Create a team to group projects and invite people to them." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {teams.map((t) => (
            <TeamCard key={t.id} t={t} projects={projects.filter((p) => p.team_id === t.id)} light={light} />
          ))}
        </div>
      )}
    </div>
  );
}
