import { api, type Webhook } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Badge, Button, EmptyState, Input } from "@/components/ui";
import { Webhook as WebhookIcon } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Webhooks({ id }: { id: string }) {
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    api.webhooks(id).then((r) => setHooks(r.webhooks)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createWebhook(id, { name, url, secret: secret || undefined });
      setName("");
      setUrl("");
      setSecret("");
      toast("Webhook added", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <form onSubmit={add} className="surface grid grid-cols-1 gap-2 rounded-panel p-3 sm:grid-cols-[1fr_2fr_1fr_auto]">
        <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Input
          placeholder="https://example.com/hook"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="font-mono"
          required
        />
        <Input
          placeholder="secret (optional)"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          type="password"
          autoComplete="new-password"
        />
        <Button type="submit" size="sm">
          Add
        </Button>
      </form>
      <Err msg={error} />
      {hooks.length === 0 ? (
        <EmptyState
          icon={WebhookIcon}
          title="No webhooks yet"
          hint="Get signed POST requests for every deployment event."
        />
      ) : (
        <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
          {hooks.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Lamp tone={w.status === "active" ? "go" : "off"} size={7} />
                  <span className="text-[13.5px] font-medium">{w.name}</span>
                  {w.has_secret && <Badge variant="secondary">Signed</Badge>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 pl-[17px]">
                  <span className="truncate font-mono text-[12px] text-muted-foreground">{w.url}</span>
                  {w.events.map((ev) => (
                    <Badge key={ev} variant="outline" className="font-mono text-[10.5px]">
                      {ev}
                    </Badge>
                  ))}
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  api
                    .deleteWebhook(id, w.id)
                    .then(() => {
                      toast("Webhook deleted", "off");
                      load();
                    })
                    .catch(() => {})
                }
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
