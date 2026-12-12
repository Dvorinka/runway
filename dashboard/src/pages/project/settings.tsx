import { api, type DeployHook, type Project, type RemoteNode } from "@/lib/api";
import { AvatarRow, Button, Card, ComboBox, CopyButton, Input, SectionHead, Skeleton, TimeAgo } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Link2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Err } from "./shared";

import {
  DockerBuild,
  DeployRules,
  Environments,
  Firewall,
  HealthCheck,
  PreviewDomain,
  Retention,
  StatusPageCard,
} from "./settings-ops";

export function Settings({ id, project }: { id: string; project: Project | null }) {
  const [nodes, setNodes] = useState<RemoteNode[]>([]);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.nodes().then((r) => setNodes(r.nodes)).catch(() => {});
  }, []);

  async function assign(nodeId: string) {
    setError("");
    setMsg("");
    try {
      await api.patchProject(id, { remote_node_id: nodeId || null });
      setMsg("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  async function doExport() {
    const data = await api.exportProject(id);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${project?.name ?? "project"}-export.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function doImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setMsg("");
    try {
      await api.importProject(id, JSON.parse(await file.text()));
      setMsg("Imported. Config merged; env vars and redirect rules added.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "import failed");
    }
    e.target.value = "";
  }

  const [avatarKey, setAvatarKey] = useState(0);
  const groups: { id: string; title: string; body: React.ReactNode }[] = [
    {
      id: "general",
      title: "General",
      body: (
        <>
          {project && (
            <Card className="p-4">
              <h3 className="mb-3 text-[14px] font-semibold">Avatar</h3>
              <AvatarRow
                key={avatarKey}
                kind="project"
                id={project.id}
                name={project.name}
                hasAvatar={project.has_avatar}
                onChanged={() => {
                  project.has_avatar = !project.has_avatar;
                  setAvatarKey((k) => k + 1);
                }}
              />
            </Card>
          )}
          <Card className="p-4">
            <h3 className="text-[14px] font-semibold">Remote Docker node</h3>
            <p className="mb-3 mt-1 text-[13px] text-muted-foreground">
              Deploy to a remote Docker daemon. Its published port must be reachable from Traefik.
            </p>
            <ComboBox
              value={project?.remote_node_id ?? ""}
              onChange={(v) => assign(v)}
              options={[
                { value: "", label: "Local daemon" },
                ...nodes.map((n) => ({
                  value: n.id,
                  label: n.name,
                  hint: `${n.host}${n.status !== "online" ? ", offline" : ""}`,
                })),
              ]}
              placeholder="Local daemon"
              searchPlaceholder="Search nodes…"
            />
          </Card>
        </>
      ),
    },
    {
      id: "build",
      title: "Build and deploy",
      body: (
        <>
          <Environments id={id} project={project} />
          <DockerBuild id={id} project={project} />
          <HealthCheck id={id} project={project} />
          <DeployRules id={id} project={project} />
          <DeployHooks id={id} />
        </>
      ),
    },
    {
      id: "edge",
      title: "Edge and access",
      body: (
        <>
          <Firewall id={id} project={project} />
          <PreviewDomain id={id} project={project} />
          <StatusPageCard id={id} project={project} />
        </>
      ),
    },
    {
      id: "data",
      title: "Data",
      body: (
        <>
          <Retention id={id} project={project} />
          <Card className="p-4">
            <h3 className="text-[14px] font-semibold">Export and import</h3>
            <p className="mb-3 mt-1 text-[13px] text-muted-foreground">
              Move config, env var names and redirect rules between instances as JSON.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => doExport().catch(() => {})}>
                Export JSON
              </Button>
              <Button variant="outline" size="sm" onClick={() => importRef.current?.click()}>
                Import JSON
              </Button>
              <input ref={importRef} type="file" accept=".json" hidden onChange={doImport} />
            </div>
          </Card>
        </>
      ),
    },
  ];
  if (project) groups.push({ id: "danger", title: "Danger zone", body: <DangerZone project={project} /> });

  return (
    <div className="xl:grid xl:grid-cols-[168px_minmax(0,1fr)] xl:gap-10">
      <nav aria-label="Settings sections" className="hidden xl:block">
        <ul className="sticky top-20 space-y-0.5">
          {groups.map((g) => (
            <li key={g.id}>
              <button
                onClick={() => document.getElementById(`settings-${g.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className={cn(
                  "w-full rounded-control px-2.5 py-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                  g.id === "danger" && "hover:text-stop",
                )}
              >
                {g.title}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-10">
        {(error || msg) && (
          <div>
            <Err msg={error} />
            {msg && <p className="text-[13px] text-go">{msg}</p>}
          </div>
        )}
        {groups.map((g) => (
          <section key={g.id} id={`settings-${g.id}`} className="scroll-mt-20" aria-labelledby={`settings-${g.id}-h`}>
            <h2 id={`settings-${g.id}-h`} className={cn("mb-3 text-[15px] font-semibold", g.id === "danger" && "text-stop")}>
              {g.title}
            </h2>
            <div className="space-y-4">{g.body}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Tokenized URLs that start a deployment on POST. The full URL is
 *  shown once at creation; only a hash is stored. */
export function DeployHooks({ id }: { id: string }) {
  const [hooks, setHooks] = useState<DeployHook[] | null>(null);
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fresh, setFresh] = useState<{ name: string; url: string } | null>(null);

  const load = () => api.deployHooks(id).then((r) => setHooks(r.hooks)).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await api.createDeployHook(id, { name: name.trim() || undefined, branch: branch.trim() || undefined });
      setFresh({ name: r.hook.name, url: r.url });
      setName("");
      setBranch("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4" data-testid="deploy-hooks">
      <SectionHead icon={Link2} title="Deploy hooks">
        A URL that starts a deployment when something sends it a POST: a CMS publish, a scheduler, another CI.
      </SectionHead>

      {fresh && (
        <div className="mb-4 rounded-card border border-hold/40 bg-hold/10 p-3" role="status">
          <p className="text-[13px] font-medium">Copy the {fresh.name} hook now. Runway keeps only a hash of it.</p>
          <div className="mt-2 flex items-center gap-1 rounded-control border border-border bg-card py-1 pl-3 pr-1">
            <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{fresh.url}</code>
            <CopyButton value={fresh.url} label="Copy hook URL" className="h-7 w-7 shrink-0" />
          </div>
          <div className="mt-2 flex items-center gap-1 rounded-control bg-sunken py-1 pl-3 pr-1">
            <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground">curl -X POST {fresh.url}</code>
            <CopyButton value={`curl -X POST ${fresh.url}`} label="Copy curl command" className="h-7 w-7 shrink-0" />
          </div>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setFresh(null)}>
            Done
          </Button>
        </div>
      )}

      {hooks === null ? (
        <Skeleton className="h-12" />
      ) : hooks.length > 0 ? (
        <ul className="mb-4 divide-y divide-border rounded-card border border-border">
          {hooks.map((h) => (
            <li key={h.id} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[13.5px] font-medium">
                  {h.name}
                  <span className="rounded-chip border border-border px-1.5 font-mono text-[11px] font-normal text-muted-foreground">
                    {h.branch ?? "production branch"}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted-foreground">
                  <code className="truncate font-mono">{h.url}</code>
                  <span className="shrink-0">
                    created <TimeAgo at={h.created_at} />
                  </span>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Revoke ${h.name}`}
                title="Revoke"
                onClick={() => {
                  if (!confirm(`Revoke the ${h.name} deploy hook? Anything still calling it will get a 404.`)) return;
                  api.deleteDeployHook(id, h.id).then(load).catch((e) => setErr(e.message));
                }}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-[13px] text-muted-foreground">No hooks yet.</p>
      )}

      <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. cms" maxLength={64} className="sm:max-w-48" />
        <Input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Branch (default: production)" className="font-mono sm:max-w-64" />
        <Button type="submit" variant="outline" disabled={busy} data-testid="create-deploy-hook">
          {busy ? "Creating…" : "Create hook"}
        </Button>
      </form>
      <Err msg={err} />
    </Card>
  );
}

export function DangerZone({ project }: { project: Project }) {
  const nav = useNavigate();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function destroy() {
    setBusy(true);
    setErr("");
    try {
      await api.deleteProject(project.id, confirm);
      nav("/projects");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "failed");
      setBusy(false);
    }
  }

  return (
    <Card className="border-stop/40 p-4">
      <h3 className="text-[14px] font-semibold">Delete project</h3>
      <p className="mb-3 mt-1 text-[13px] text-muted-foreground">
        Removes all deployments, containers, domains and edge config. Type{" "}
        <span className="font-mono text-foreground">{project.name}</span> to confirm.
      </p>
      <div className="flex gap-2">
        <Input
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder={project.name}
          className="max-w-56"
        />
        <Button
          variant="destructive"
          size="sm"
          disabled={busy || confirm !== project.name}
          onClick={destroy}
        >
          Delete
        </Button>
      </div>
      <Err msg={err} />
    </Card>
  );
}

