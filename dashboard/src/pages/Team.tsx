import {
  api,
  ApiRequestError,
  type AffectedItem,
  type AuditEntry,
  type Me,
  type Project,
  type Storage,
  type TeamDetail,
  type TeamInvite,
  type TeamKernStatus,
  type TeamWebhook,
} from "@/lib/api";
import { Avatar, AvatarRow, Badge, Button, Card, CardFooter, ComboBox, EmptyState, Field, Input, SectionHead, Skeleton } from "@/components/ui";
import { Lamp } from "@/components/brand";
import { Chip, SettingsShell, type SettingsGroup } from "@/components/SettingsShell";
import { AuditFeed } from "@/components/AuditFeed";
import { ScrollText, Users, Webhook } from "@/components/icons";
import { Cloud, Database, Hammer, MailPlus, SlidersHorizontal, Trash2 } from "@/components/icons-extra";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

function Err({ msg }: { msg: string }) {
  return msg ? <p className="mb-3 text-xs text-destructive">{msg}</p> : null;
}

function Members({ team, myRole, me, reload }: {
  team: TeamDetail;
  myRole: string;
  me: Me;
  reload: () => void;
}) {
  const admin = myRole === "owner" || myRole === "admin";
  const [error, setError] = useState("");
  const act = (p: Promise<unknown>) => p.then(reload).catch((e) => setError(e.message));
  return (
    <Card className="p-5">
      <SectionHead icon={Users} title="Members">
        {team.members.length} {team.members.length === 1 ? "person" : "people"} with access to this team's projects.
      </SectionHead>
      <Err msg={error} />
      <ul className="-mx-5 -mb-5 divide-y divide-border border-t border-border">
        {team.members.map((m) => (
          <li key={m.user_id} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar kind="user" id={m.user_id} name={m.username} className="h-8 w-8 text-[12px]" />
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium">
                  {m.username}
                  {m.user_id === me.id && <span className="ml-2 text-[12px] font-normal text-faint">You</span>}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {admin && m.user_id !== me.id ? (
                <ComboBox
                  className="w-28"
                  value={m.role}
                  onChange={(v) => act(api.updateMember(team.id, m.user_id, v))}
                  options={[
                    { value: "owner", label: "Owner" },
                    { value: "admin", label: "Admin" },
                    { value: "member", label: "Member" },
                  ]}
                  placeholder="Role"
                />
              ) : (
                <Badge variant={m.role === "owner" ? "brand" : m.role === "admin" ? "default" : "secondary"}>{m.role}</Badge>
              )}
              {(admin || m.user_id === me.id) && (
                <Button variant="ghost" size="sm" onClick={() => act(api.removeMember(team.id, m.user_id))}>
                  {m.user_id === me.id ? "Leave" : "Remove"}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Invites({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.invites(teamId).then((r) => setInvites(r.invites)).catch(() => {}),
    [teamId],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createInvite(teamId, email, role);
      setEmail("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={MailPlus} title="Invites">
        Emailed invite links expire after 30 days; the recipient's account email must match.
      </SectionHead>
      {admin && (
        <form onSubmit={invite} className="mb-4 grid grid-cols-1 sm:grid-cols-[1fr_120px_auto] gap-2">
          <Input
            type="email"
            placeholder="user@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <ComboBox
            value={role}
            onChange={setRole}
            options={[
              { value: "member", label: "member" },
              { value: "admin", label: "admin" },
              { value: "owner", label: "owner" },
            ]}
            placeholder="role…"
          />
          <Button type="submit" size="sm">
            Invite
          </Button>
        </form>
      )}
      <Err msg={error} />
      <div className="stagger grid grid-cols-1 gap-2">
        {invites.map((i) => (
          <div
            key={i.id}
            className="flex items-center justify-between rounded-md border border-border px-3 py-2"
          >
            <div className="text-sm">
              {i.email}
              <span className="ml-2 text-xs text-muted-foreground">
                {i.role} · expires {new Date(i.expires_at).toLocaleDateString()}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={i.status === "pending" ? "warning" : "secondary"}>{i.status}</Badge>
              {admin && i.status === "pending" && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => api.revokeInvite(teamId, i.id).then(load).catch(() => {})}
                >
                  Revoke
                </Button>
              )}
            </div>
          </div>
        ))}
        {invites.length === 0 && (
          <p className="text-xs text-muted-foreground">No invites.</p>
        )}
      </div>
    </Card>
  );
}

const DB_ENGINES = ["sqlite", "postgres", "mongodb"];

function StorageSection({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [items, setItems] = useState<Storage[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState("database");
  const [engine, setEngine] = useState("postgres");
  const [linkTarget, setLinkTarget] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
    affected: AffectedItem[];
  } | null>(null);

  const load = useCallback(() => {
    api.storage(teamId).then((r) => setItems(r.storage)).catch((e) => setError(e.message));
    api
      .projects()
      .then((r) => setProjects(r.projects.filter((p) => p.team_id === teamId)))
      .catch(() => {});
  }, [teamId]);
  useEffect(() => {
    load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createStorage(teamId, {
        name,
        type,
        ...(type === "database" || type === "kv" ? { engine } : {}),
      });
      setName("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  const act = (p: Promise<unknown>) => p.then(load).catch((e) => setError(e.message));

  async function removeStorage(s: Storage, confirmed: boolean) {
    setError("");
    try {
      await api.deleteStorage(teamId, s.id, confirmed);
      setPendingDelete(null);
      load();
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "requires_confirmation") {
        setPendingDelete({ id: s.id, name: s.name, affected: e.affected ?? [] });
      } else {
        setError(e instanceof Error ? e.message : "failed");
      }
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={Database} title="Storage">
        Team-scoped databases, volumes, and key-value stores. Linked storages are mounted at
        /data and reachable on a private network from deployments.
      </SectionHead>
      {admin && (
        <form onSubmit={create} className="mb-4 grid grid-cols-1 sm:grid-cols-[1fr_120px_130px_auto] gap-2">
          <Input
            placeholder="name [a-z0-9-_]"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <ComboBox
            value={type}
            onChange={setType}
            options={[
              { value: "database", label: "database" },
              { value: "kv", label: "kv" },
              { value: "volume", label: "volume" },
              { value: "queue", label: "queue" },
            ]}
            placeholder="type…"
          />
          {type === "database" ? (
            <ComboBox
              value={engine}
              onChange={setEngine}
              options={DB_ENGINES.map((e2) => ({ value: e2, label: e2 }))}
              placeholder="engine…"
              searchPlaceholder="Search engines…"
            />
          ) : type === "kv" ? (
            <ComboBox value="redis" onChange={() => {}} options={[{ value: "redis", label: "redis" }]} disabled />
          ) : (
            <span />
          )}
          <Button type="submit" size="sm">
            Create
          </Button>
        </form>
      )}
      <Err msg={error} />
      <div className="stagger grid grid-cols-1 gap-2">
        {items.map((s) => (
          <div key={s.id} className="rounded-md border border-border px-3 py-2">
            <div className="flex items-center justify-between">
              <div className="text-sm">
                {s.name}
                <span className="ml-2 text-xs text-muted-foreground">
                  {s.type} · {s.engine}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={s.status === "ready" ? "success" : "warning"}>{s.status}</Badge>
                {admin && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => act(api.resetStorage(teamId, s.id))}
                    >
                      Reset
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeStorage(s, false)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </div>
            {s.error && <p className="mt-1 text-xs text-destructive">{s.error}</p>}
            {pendingDelete?.id === s.id && (
              <div className="mt-2 rounded-md border border-destructive/40 p-2 text-xs">
                <p className="font-medium">Linked to active projects:</p>
                <ul className="mt-1 list-disc pl-5 font-mono">
                  {pendingDelete.affected.map((a) => (
                    <li key={`${a.kind}-${a.id}`}>
                      {a.kind} {a.label} ({a.id})
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-2">
                  <Button variant="destructive" size="sm" onClick={() => removeStorage(s, true)}>
                    Delete anyway
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingDelete(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {s.links.map((l) => (
                <Badge key={l.project_id} variant="outline" className="gap-1">
                  <Link to={`/projects/${l.project_id}`} className="hover:underline">
                    {l.project_name}
                  </Link>
                  {admin && (
                    <button
                      className="ml-1 text-muted-foreground hover:text-foreground"
                      onClick={() => act(api.unlinkStorage(teamId, s.id, l.project_id))}
                    >
                      ×
                    </button>
                  )}
                </Badge>
              ))}
              {admin && projects.length > 0 && (
                <div className="flex items-center gap-1">
                  <ComboBox
                    className="w-40"
                    value={linkTarget[s.id] ?? ""}
                    onChange={(v) => setLinkTarget((t) => ({ ...t, [s.id]: v }))}
                    options={projects
                      .filter((p) => !s.links.some((l) => l.project_id === p.id))
                      .map((p) => ({ value: p.id, label: p.name }))}
                    placeholder="link project…"
                    searchPlaceholder="Search projects…"
                  />
                  {linkTarget[s.id] && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7"
                      onClick={() => act(api.linkStorage(teamId, s.id, linkTarget[s.id]))}
                    >
                      Link
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {items.length === 0 && <p className="text-xs text-muted-foreground">No storage yet.</p>}
      </div>
    </Card>
  );
}

function Webhooks({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [hooks, setHooks] = useState<TeamWebhook[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.teamWebhooks(teamId).then((r) => setHooks(r.webhooks)).catch(() => {}),
    [teamId],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createTeamWebhook(teamId, {
        name,
        url,
        ...(secret ? { secret } : {}),
      });
      setName("");
      setUrl("");
      setSecret("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={Webhook} title="Team webhooks">
        Deployment events for every project in this team, signed with X-Runway-Signature.
      </SectionHead>
      {admin && (
        <form onSubmit={create} className="mb-4 grid grid-cols-1 sm:grid-cols-[1fr_2fr_1fr_auto] gap-2">
          <Input placeholder="name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input
            type="url"
            placeholder="https://example.com/hook"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <Input
            type="password"
            autoComplete="new-password"
            placeholder="secret (optional)"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
          <Button type="submit" size="sm">
            Add
          </Button>
        </form>
      )}
      <Err msg={error} />
      <div className="stagger grid grid-cols-1 gap-2">
        {hooks.map((h) => (
          <div
            key={h.id}
            className="flex items-center justify-between rounded-md border border-border px-3 py-2"
          >
            <div className="text-sm">
              {h.name}
              <span className="ml-2 font-mono text-xs text-muted-foreground">{h.url}</span>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={h.status === "active" ? "success" : "secondary"}>{h.status}</Badge>
              {admin && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => api.deleteTeamWebhook(teamId, h.id).then(load).catch(() => {})}
                >
                  Delete
                </Button>
              )}
            </div>
          </div>
        ))}
        {hooks.length === 0 && <p className="text-xs text-muted-foreground">No webhooks.</p>}
      </div>
    </Card>
  );
}

function Cloudflare({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.cfStatus>> | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => api.cfStatus(teamId).then(setStatus).catch((e) => setError(e.message)),
    [teamId],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.cfConnect(teamId, token.trim());
      setToken("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "connect failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <SectionHead icon={Cloud} title="Cloudflare">
        One-token setup: DNS records are created automatically when you assign a domain. When
        the instance sits behind CGNAT or a private IP, a cloudflared tunnel is created and
        hostnames route through it — no inbound ports needed.
      </SectionHead>
      {status?.connected ? (
        <div className="flex items-center justify-between">
          <div className="text-sm">
            <span className="text-muted-foreground">Account:</span> {status.account_name}
            {status.tunnel_name && (
              <span className="ml-3 text-xs text-muted-foreground">
                tunnel {status.tunnel_name} · {status.container_status ?? "unknown"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="success">connected</Badge>
            {admin && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => api.cfDisconnect(teamId).then(load).catch((e) => setError(e.message))}
              >
                Disconnect
              </Button>
            )}
          </div>
        </div>
      ) : (
        admin && (
          <form onSubmit={connect} className="flex gap-2">
            <Input
              type="password"
              autoComplete="new-password"
              placeholder="API token (Zone.DNS edit on your zones)"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </form>
        )
      )}
      {!status?.connected && !admin && (
        <p className="text-xs text-muted-foreground">Not connected.</p>
      )}
      <Err msg={error} />
    </Card>
  );
}

function KernExecutor({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [status, setStatus] = useState<TeamKernStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [url, setUrl] = useState("");
  const [project, setProject] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    api
      .teamKern(teamId)
      .then((s) => {
        setStatus(s);
        setUrl(s.url ?? "");
        setProject(s.project ?? "");
        setLoadError(false);
      })
      .catch((e) => {
        setLoadError(true);
        setError(e instanceof Error ? e.message : "Failed to load KERN status");
      })
      .finally(() => setLoading(false));
  }, [teamId]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMsg("");
    setBusy(true);
    try {
      const next = await api.putTeamKern(teamId, {
        url: url.trim(),
        project: project.trim(),
        token: token.trim(),
      });
      setStatus(next);
      setToken("");
      setMsg("KERN executor credentials saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setError("");
    setMsg("");
    setBusy(true);
    try {
      await api.deleteTeamKern(teamId);
      setStatus({ configured: false, has_token: false });
      setToken("");
      setUrl("");
      setProject("");
      setConfirmDisconnect(false);
      setMsg("Team KERN credentials removed. Projects fall back to instance env.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed");
    } finally {
      setBusy(false);
    }
  }

  const updatedLabel =
    status?.updated_at && !Number.isNaN(new Date(status.updated_at).getTime())
      ? new Date(status.updated_at).toLocaleDateString()
      : null;

  return (
    <Card className="p-5" data-testid="team-kern-card">
      <SectionHead
        icon={Hammer}
        title="KERN executor"
        action={
          <span className="inline-flex items-center gap-2 text-[12.5px] font-medium">
            <Lamp
              tone={loading || loadError ? "off" : status?.configured ? "go" : "off"}
              size={7}
            />
            {loading ? "Checking..." : loadError ? "Status unavailable" : status?.configured ? "Configured" : "Instance default"}
          </span>
        }
      >
        Team-scoped credentials for offloading static and server builds to a KERN control plane.
        Tokens are encrypted at rest and never returned.
      </SectionHead>
      {status?.configured && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-raised/50 px-3 py-2.5 text-[13px]">
          <div className="min-w-0">
            <div className="truncate font-mono text-[12.5px] text-foreground" title={status.url}>{status.url}</div>
            <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
              <span>Project <span className="break-all font-mono text-foreground">{status.project}</span></span>
              {updatedLabel ? <span>updated {updatedLabel}</span> : null}
            </div>
          </div>
          {admin && !confirmDisconnect && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setConfirmDisconnect(true)}
            >
              Disconnect
            </Button>
          )}
        </div>
      )}
      {status?.configured && admin && confirmDisconnect && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-stop/40 bg-stop/10 px-3 py-2.5">
          <span className="text-[12.5px] text-foreground">
            Remove team KERN credentials? Projects fall back to instance env.
          </span>
          <div className="flex gap-1.5">
            <Button variant="destructive" size="sm" disabled={busy} onClick={disconnect}>
              {busy ? "Removing..." : "Remove credentials"}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmDisconnect(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {admin && (
        <form onSubmit={save} className="grid grid-cols-1 gap-2 sm:grid-cols-[1.4fr_0.9fr_1.1fr_auto]">
          <Input
            type="url"
            name="kern_url"
            aria-label="KERN control plane URL"
            placeholder="https://kern.example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <Input
            name="kern_project"
            aria-label="KERN project slug"
            placeholder="project slug"
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className="font-mono"
            required
          />
          <Input
            type="password"
            name="kern_token"
            aria-label="KERN API token"
            autoComplete="new-password"
            placeholder={status?.configured ? "KERN API token (required to save)" : "KERN API token"}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
          />
          <Button type="submit" size="sm" disabled={busy || !url.trim() || !project.trim() || !token.trim()}>
            {busy ? "Saving..." : "Save"}
          </Button>
        </form>
      )}
      {!admin && !loading && !loadError && !status?.configured && (
        <p className="text-xs text-muted-foreground">No team KERN credentials configured.</p>
      )}
      {msg && <p role="status" className="mt-2 text-xs text-go">{msg}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-stop">{error}</p>}
    </Card>
  );
}

function Audit({ teamId }: { teamId: string }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api.teamAudit(teamId).then((r) => setEntries(r.entries)).catch((e) => setError(e.message));
  }, [teamId]);
  return (
    <Card className="p-5">
      <SectionHead icon={ScrollText} title="Audit log" />
      <Err msg={error} />
      {entries.length === 0 && !error ? (
        <p className="text-xs text-muted-foreground">No entries.</p>
      ) : (
        <AuditFeed entries={entries} />
      )}
    </Card>
  );
}

export default function TeamPage({ me }: { me: Me }) {
  const { id } = useParams<{ id: string }>();
  const [team, setTeam] = useState<TeamDetail | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    if (!id) return;
    api.team(id).then((r) => {
      setTeam(r.team);
      setName(r.team.name);
    }).catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (!team) {
    return (
      <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
        {error ? (
          <EmptyState icon={Users} title="Team unavailable" hint={error} />
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[104px]" />
            ))}
          </div>
        )}
      </div>
    );
  }

  const myRole = team.members.find((m) => m.user_id === me.id)?.role ?? "member";
  const admin = myRole === "owner" || myRole === "admin";

  async function rename(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.renameTeam(team!.id, name);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  const groups: SettingsGroup[] = [
    { id: "members", title: "Members", icon: Users, bare: true, body: <Members team={team} myRole={myRole} me={me} reload={load} /> },
    { id: "invites", title: "Invites", icon: MailPlus, bare: true, body: <Invites teamId={team.id} admin={admin} /> },
  ];
  if (admin)
    groups.push({
      id: "general",
      title: "General",
      icon: SlidersHorizontal,
      bare: true,
      body: (
        <Card className="p-5">
          <SectionHead icon={SlidersHorizontal} title="General">
            The team's name and avatar, as members see them.
          </SectionHead>
          <AvatarRow kind="team" id={team.id} name={team.name} hasAvatar={team.has_avatar} onChanged={load} />
          <form onSubmit={rename}>
            <Field label="Team name" className="max-w-md">
              <Input value={name} onChange={(e) => setName(e.target.value)} required aria-label="Team name" />
            </Field>
            <CardFooter>
              <Button type="submit" size="sm" disabled={!name.trim() || name === team.name}>
                Save
              </Button>
            </CardFooter>
          </form>
        </Card>
      ),
    });
  groups.push(
    { id: "storage", title: "Storage", icon: Database, section: "Integrations", bare: true, body: <StorageSection teamId={team.id} admin={admin} /> },
    { id: "cloudflare", title: "Cloudflare", icon: Cloud, bare: true, body: <Cloudflare teamId={team.id} admin={admin} /> },
    { id: "kern", title: "KERN executor", icon: Hammer, bare: true, body: <KernExecutor teamId={team.id} admin={admin} /> },
    { id: "webhooks", title: "Webhooks", icon: Webhook, bare: true, body: <Webhooks teamId={team.id} admin={admin} /> },
  );
  if (admin) groups.push({ id: "audit", title: "Audit log", icon: ScrollText, bare: true, body: <Audit teamId={team.id} /> });
  if (myRole === "owner")
    groups.push({
      id: "danger",
      title: "Delete team",
      icon: Trash2,
      danger: true,
      bare: true,
      body: <DeleteTeam team={team} onError={setError} />,
    });

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      <div className="surface relative mb-10 overflow-hidden rounded-panel" data-testid="team-header">
        <div className="plate absolute inset-y-0 right-0 hidden w-[46%] opacity-70 [mask-image:linear-gradient(to_left,black,transparent)] sm:block" aria-hidden />
        <div className="relative flex flex-wrap items-center gap-x-5 gap-y-4 p-5 sm:p-6">
          <Avatar kind="team" id={team.id} name={team.name} hasAvatar={team.has_avatar} className="h-16 w-16 rounded-[16px] text-[22px] ring-4 ring-card" />
          <div className="min-w-0 flex-1">
            <h1 className="title-condensed break-words text-[24px] leading-[1.08] sm:text-[28px]">{team.name}</h1>
            <p className="mt-1 flex flex-wrap gap-x-3 text-[13.5px] text-muted-foreground">
              {team.slug && <span className="font-mono text-[12.5px] leading-[1.6]">{team.slug}</span>}
              <span>
                {team.members.length} {team.members.length === 1 ? "member" : "members"}
              </span>
            </p>
          </div>
          <Chip tone={myRole === "owner" ? "go" : "off"}>
            {myRole === "owner" ? "Owner" : myRole === "admin" ? "Admin" : "Member"}
          </Chip>
        </div>
      </div>
      <Err msg={error} />
      <SettingsShell groups={groups} prefix="team" />
    </div>
  );
}

function DeleteTeam({ team, onError }: { team: TeamDetail; onError: (m: string) => void }) {
  const nav = useNavigate();
  const [confirm, setConfirm] = useState("");
  return (
    <Card className="surface-danger p-5">
      <SectionHead icon={Trash2} title="Delete team" danger>
        Removes the team, its members' access and its settings. Type{" "}
        <span className="font-mono text-foreground">{team.name}</span> to confirm.
      </SectionHead>
      <div className="flex flex-wrap gap-2">
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={team.name} className="max-w-64" />
        <Button
          variant="destructive"
          size="sm"
          className="h-9"
          disabled={confirm !== team.name}
          onClick={() =>
            api
              .deleteTeam(team.id)
              .then(() => nav("/teams"))
              .catch((e) => onError(e instanceof Error ? e.message : "failed"))
          }
        >
          Delete team
        </Button>
      </div>
    </Card>
  );
}
