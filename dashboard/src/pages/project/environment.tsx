import { api, type EnvVar, type Project } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { toast } from "@/components/Toast";
import { Button, ComboBox, CopyButton, EmptyState, EnvChip, Input } from "@/components/ui";
import { KeyRound, Search } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Environment({ id, project: parentProject }: { id: string; project?: Project }) {
  const { data: fetchedProject } = useCached(
    !parentProject ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const project = parentProject ?? fetchedProject;
  const [vars, setVars] = useState<EnvVar[]>([]);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [scope, setScope] = useState("");
  const [query, setQuery] = useState("");
  const [bulk, setBulk] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [error, setError] = useState("");

  const scopes = ((project?.environments ?? []) as { id?: string }[])
    .map((e) => e.id ?? "")
    .filter(Boolean);

  const load = () => {
    api.getEnv(id).then((r) => setVars(r.env)).catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
  }, [id]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.patchEnv(id, [{ key, value, environment: scope || undefined }]);
      setKey("");
      setValue("");
      toast("Environment variable saved", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  async function addBulk(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const pairs = bulkText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => {
        const i = l.indexOf("=");
        return { key: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
      })
      .filter((p) => p.key);
    if (pairs.length === 0) {
      setError("no KEY=value lines found");
      return;
    }
    try {
      await api.patchEnv(id, pairs);
      setBulkText("");
      setBulk(false);
      toast(`Added ${pairs.length} variable${pairs.length === 1 ? "" : "s"}`, "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  const q = query.trim().toLowerCase();
  const filtered = q
    ? vars.filter((v) => v.key.toLowerCase().includes(q) || (v.environment ?? "").toLowerCase().includes(q))
    : vars;

  return (
    <div className="max-w-3xl space-y-4">
      {bulk ? (
        <form onSubmit={addBulk} className="surface grid grid-cols-1 gap-2 rounded-panel p-3.5">
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={"KEY=value\nANOTHER=thing\n# comments ignored"}
            rows={6}
            autoFocus
            className="w-full rounded-control border border-border bg-card px-3 py-2 font-mono text-[13px] placeholder:text-faint hover:border-rule-strong focus:border-brand/70 focus:outline-none focus:ring-3 focus:ring-brand/15"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!bulkText.trim()}>
              Add all
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setBulk(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={add} className="surface grid grid-cols-1 gap-2 rounded-panel p-3 sm:grid-cols-[1fr_1fr_130px_auto_auto]">
          <Input placeholder="KEY" value={key} onChange={(e) => setKey(e.target.value)} className="font-mono" required />
          <Input placeholder="value" value={value} onChange={(e) => setValue(e.target.value)} className="font-mono" />
          <ComboBox
            value={scope}
            onChange={setScope}
            options={[
              { value: "", label: "All envs" },
              ...scopes.map((s) => ({ value: s, label: s })),
            ]}
            placeholder="scope…"
          />
          <Button type="submit" size="sm">
            Add
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setBulk(true)}>
            Paste .env
          </Button>
        </form>
      )}

      {vars.length > 5 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Filter variables"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
      )}

      <Err msg={error} />

      {vars.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="No environment variables yet"
          hint="Add a key above, or paste a .env file."
        />
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-muted-foreground">No matching variables.</p>
      ) : (
        <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
          {filtered.map((v) => (
            <li key={`${v.key}:${v.environment}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="truncate font-mono text-[13px] font-medium">{v.key}</span>
                {v.environment && <EnvChip env={v.environment} />}
              </div>
              <div className="flex items-center gap-2">
                <span className="max-w-44 truncate font-mono text-[12px] text-muted-foreground">
                  {v.value || "••••"}
                </span>
                {v.value && <CopyButton value={v.value} label={`Copy ${v.key}`} />}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    api
                      .patchEnv(id, [
                        { key: v.key, environment: v.environment ?? undefined, delete: true },
                      ])
                      .then(() => {
                        toast(`Removed ${v.key}`, "off");
                        load();
                      })
                      .catch(() => {})
                  }
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
