import { api, type RedirectRule } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Button, ComboBox, EmptyState, Input } from "@/components/ui";
import { ArrowRightLeft } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Redirects({ id }: { id: string }) {
  const [rules, setRules] = useState<RedirectRule[]>([]);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("301");
  const [error, setError] = useState("");

  const load = () =>
    api.redirects(id).then((r) => setRules(r.redirect_rules)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createRedirect(id, {
        source_path: source,
        target_url: target,
        status_code: Number(code),
      });
      setSource("");
      setTarget("");
      toast("Redirect rule added", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <form onSubmit={add} className="surface grid grid-cols-1 gap-2 rounded-panel p-3 sm:grid-cols-[1fr_1fr_92px_auto]">
        <Input
          placeholder="/old-path"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="font-mono"
          required
        />
        <Input
          placeholder="https://example.com/new"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="font-mono"
          required
        />
        <ComboBox
          value={code}
          onChange={setCode}
          options={["301", "302", "307", "308"].map((c) => ({ value: c, label: c }))}
          placeholder="Code…"
        />
        <Button type="submit" size="sm">
          Add
        </Button>
      </form>
      <Err msg={error} />
      {rules.length === 0 ? (
        <EmptyState
          icon={ArrowRightLeft}
          title="No redirect rules yet"
          hint="Send an old path to its new home with 301, 302, 307, or 308."
        />
      ) : (
        <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Lamp tone={r.enabled ? "go" : "off"} size={7} />
                <span className="truncate font-mono text-[13px]">
                  <span className="font-medium text-foreground">{r.source_path}</span>
                  <span className="mx-2 text-faint">→</span>
                  <span className="text-muted-foreground">{r.target_url}</span>
                </span>
                <span className="rounded-chip bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {r.status_code}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="mr-1 text-[12px] text-muted-foreground">{r.enabled ? "Active" : "Paused"}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    api.patchRedirect(id, r.id, { enabled: !r.enabled }).then(load).catch(() => {})
                  }
                >
                  {r.enabled ? "Pause" : "Enable"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    api
                      .deleteRedirect(id, r.id)
                      .then(() => {
                        toast("Redirect deleted", "off");
                        load();
                      })
                      .catch(() => {})
                  }
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
