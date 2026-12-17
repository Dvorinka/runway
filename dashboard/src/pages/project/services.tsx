import { api, type Service } from "@/lib/api";
import { toast } from "@/components/Toast";
import { Button, EmptyState, Input } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Err } from "./shared";
import { useEffect, useState } from "react";
import { Database, LayoutDashboard, RefreshCw, Trash2 } from "@/components/icons";

export function Services({ id }: { id: string }) {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState<{ kind: string; value: string } | null>(null);
  const [activeKind, setActiveKind] = useState<"blob" | "kv" | null>(null);
  const [objects, setObjects] = useState<{ id: string; key: string; size: number }[]>([]);
  const [kvEntries, setKvEntries] = useState<{ key: string; size: number }[]>([]);
  const [prefix, setPrefix] = useState("");

  const load = () => {
    setLoading(true);
    api.services(id)
      .then((r) => setServices(r.services))
      .catch((e) => setError(e instanceof Error ? e.message : "failed to load services"))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [id]);

  async function enable(kind: "blob" | "kv") {
    setError("");
    try {
      await api.enableService(id, kind);
      toast(`${kind} enabled`, "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `failed to enable ${kind}`);
    }
  }

  async function disable(kind: "blob" | "kv", purge: boolean) {
    setError("");
    if (purge && !window.confirm(`Type "${kind}" to confirm purge (deletes all data):`)) {
      // prompt-free guard: require exact match below via a second confirm
      const confirm = window.prompt(`Confirm by typing ${kind}:`);
      if (confirm !== kind) return;
    }
    try {
      await api.disableService(id, kind, purge);
      toast(`${kind} ${purge ? "purged" : "disabled"}`, "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `failed to disable ${kind}`);
    }
  }

  async function rotate(kind: "blob" | "kv") {
    setError("");
    try {
      const res = await api.rotateService(id, kind);
      setSecret({ kind, value: res.secret });
      toast(`${kind} token rotated — secret shown once`, "go");
    } catch (err) {
      setError(err instanceof Error ? err.message : `failed to rotate ${kind}`);
    }
  }

  async function loadObjects() {
    try {
      const r = await api.blobObjects(id, prefix);
      setObjects(r.objects.map((o) => ({ id: o.id, key: o.key, size: o.size })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to load objects");
    }
  }

  async function loadKv() {
    try {
      const r = await api.kvEntries(id, prefix);
      setKvEntries(r.entries.map((e) => ({ key: e.key, size: e.size })));
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to load kv entries");
    }
  }

  async function deleteObject(objectId: string) {
    if (!window.confirm("Delete this blob object?")) return;
    try {
      await api.deleteBlobObject(id, objectId);
      toast("Object deleted", "go");
      loadObjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to delete object");
    }
  }

  const byKind = (kind: "blob" | "kv") => services.find((s) => s.kind === kind);
  const blob = byKind("blob");
  const kv = byKind("kv");

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.015em]">Services</h2>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Managed app primitives: blob storage and key/value. Reachable same-origin at
            <code className="font-mono text-xs">/_runway/*</code> from deployments of this project.
          </p>
        </div>
        {error && (
          <div className="surface rounded-panel border border-destructive p-3 text-[12.5px] text-destructive">
            {error}
          </div>
        )}
      </div>

      {loading ? (
        <div className="h-[200px] flex items-center justify-center"><Err msg="Loading…" /></div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {["blob", "kv"].map((kind) => {
            const s = services.find((x) => x.kind === kind);
            const live = s ? s.tokens.join(",") : "";
            const enabled = !!s;
            return (
              <section key={kind} className={cn("surface rounded-panel p-4", !enabled ? "opacity-70" : "")}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    {kind === "blob" ? <Database className="h-5 w-5" /> : <LayoutDashboard className="h-5 w-5" />}
                    <span className="font-semibold capitalize">{kind}</span>
                  </div>
                  <span className={cn("text-[11px] font-mono px-2 py-0.5 rounded border", enabled ? "bg-green/10 border-green text-green" : "bg-amber/10 border-amber text-amber")}>
                    {enabled ? "active" : "inactive"}
                  </span>
                </div>
                <div className="space-y-2 text-[12.5px]">
                  {enabled ? (
                    <>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Status</span>
                        <span className="font-mono">{s.status}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Managed</span>
                        <span className="font-mono">{s.managed ? "yes" : "no"}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Usage</span>
                        <span className="font-mono">
                          {s.usage.keys != null ? `${s.usage.keys} keys · ${fmtBytes(s.usage.bytes)}` : s.usage.objects != null ? `${s.usage.objects} objects · ${fmtBytes(s.usage.bytes)}` : "—"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Tokens</span>
                        <span className="font-mono text-[11px] truncate max-w-[140px] title={live}">{live}</span>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          onClick={() => disable(kind, false)}
                          variant="outline"
                          size="sm"
                        >
                          Disable
                        </Button>
                        <Button onClick={() => rotate(kind)} size="sm">
                          Rotate token
                        </Button>
                        <Button
                          onClick={() => disable(kind, true)}
                          variant="destructive"
                          size="sm"
                        >
                          Purge data
                        </Button>
                      </div>
                    </>
                  ) : (
                    <Button onClick={() => enable(kind as "blob" | "kv")} size="sm">
                      Enable {kind}
                    </Button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Primitive detail panels */}
      <div className="grid gap-4 sm:grid-cols-2">
        {blob && (
          <section className="surface rounded-panel p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold">Blob objects</h3>
              <Button onClick={loadObjects} size="sm" icon={<RefreshCw className="h-4 w-4" />}>
                Refresh
              </Button>
                Refresh
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="filter by prefix…"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                className="flex-1 text-[12px]"
              />
              <Button onClick={loadObjects} size="sm">Go</Button>
            </div>
            {objects.length === 0 && !loading && (
              <EmptyState icon={<Database className="h-6 w-6" />} title="No blob objects" hint="Uploaded files land here." />
            )}
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-left pb-1">Key</th>
                  <th className="text-right pb-1">Size</th>
                  <th className="text-right pb-1 w-20">Delete</th>
                </tr>
              </thead>
              <tbody>
                {objects.map((o) => (
                  <tr key={o.id} className="border-b">
                    <td className="pb-1 font-mono truncate max-w-[200px]" title={o.key}>{o.key}</td>
                    <td className="pb-1 text-right font-mono">{fmtBytes(o.size)}</td>
                    <td className="pb-1 text-right">
                      <Button onClick={() => deleteObject(o.id)} variant="destructive" size="sm" className="h-6 px-2">
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {kv && (
          <section className="surface rounded-panel p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold">KV entries</h3>
              <Button onClick={loadKv} size="sm" icon={<RefreshCw className="h-4 w-4" />}>
                Refresh
              </Button>
                Refresh
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="filter by prefix…"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                className="flex-1 text-[12px]"
              />
              <Button onClick={loadKv} size="sm">Go</Button>
            </div>
            {kvEntries.length === 0 && !loading && (
              <EmptyState icon={<LayoutDashboard className="h-6 w-6" />} title="No KV entries" hint="Published keys land here." />
            )}
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-left pb-1">Key</th>
                  <th className="text-right pb-1">Size</th>
                </tr>
              </thead>
              <tbody>
                {kvEntries.map((e) => (
                  <tr key={e.key} className="border-b">
                    <td className="pb-1 font-mono truncate max-w-[260px]" title={e.key}>{e.key}</td>
                    <td className="pb-1 text-right font-mono">{fmtBytes(e.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {secret && (
        <div className="surface rounded-panel border border-amber p-4">
          <div className="flex items-center gap-2 mb-2">
            <Save className="h-4 w-4 text-amber" />
            <span className="font-semibold text-amber">{secret.kind} token rotated</span>
          </div>
          <div className="mb-2 text-[12px] text-muted-foreground">Secret (shown once — copy it):</div>
          <div className="flex gap-2">
            <input
              readOnly
              value={secret.value}
              className="flex-1 font-mono text-[12px] bg-background border border-input rounded px-2 py-1.5 select-all"
              onFocus={(e) => e.target.select()}
            />
            <Button size="sm" onClick={() => navigator.clipboard.writeText(secret.value).then(() => setSecret(null)).then(() => toast("Copied", "go"))}>Copy</Button>
          </div>
          <p className="mt-2 text-[11.5px] text-muted-foreground">The secret takes effect on the next deployment (env is a deploy-time snapshot).</p>
        </div>
      )}
    </div>
  );
}

function fmtBytes(n: number | null | undefined): string {
  const b = n ?? 0;
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(0)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}
