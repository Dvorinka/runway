import { api, type Service } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Button, Card, CardFooter, CopyButton, EmptyState, Input, SectionHead, Skeleton, TimeAgo } from "@/components/ui";
import { AlertTriangle, KeyRound } from "@/components/icons";
import { Database, HardDrive, RefreshCw } from "@/components/icons-extra";
import { fmtBytes } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { DOCS, Err } from "./shared";

type Kind = "blob" | "kv";

interface Row {
  id: string;
  key: string;
  size: number;
  type: string;
  at: string;
}

const KINDS: { kind: Kind; title: string; icon: typeof Database; pitch: string; noun: string }[] = [
  {
    kind: "blob",
    title: "Blob storage",
    icon: HardDrive,
    pitch: "File uploads. Public files get an unguessable URL, private files need the secret token.",
    noun: "file",
  },
  {
    kind: "kv",
    title: "KV store",
    icon: Database,
    pitch: "Small values by key, up to 64 KB each. Keys under public/ are open to the browser.",
    noun: "key",
  },
];

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

export function Services({ id }: { id: string }) {
  const [services, setServices] = useState<Service[] | null>(null);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState("");
  const [rotateConfirm, setRotateConfirm] = useState(false);
  const [rotating, setRotating] = useState(false);

  const load = useCallback(
    () =>
      api
        .services(id)
        .then((r) => {
          setServices(r.services);
          setError("");
        })
        .catch((e) => setError(message(e))),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function rotate() {
    setRotating(true);
    try {
      setSecret((await api.rotateService(id, "kv")).secret);
      setRotateConfirm(false);
      toast("Service tokens rotated", "go");
    } catch (e) {
      toast(message(e), "stop");
    } finally {
      setRotating(false);
    }
  }

  if (!services) {
    return error ? (
      <Err msg={error} />
    ) : (
      <div className="max-w-3xl space-y-4">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-4">
      <Err msg={error} />
      {KINDS.map((k) => (
        <Primitive key={k.kind} id={id} meta={k} service={services.find((s) => s.kind === k.kind)} reload={load} />
      ))}
      {services.length > 0 && (
        <Card className="p-5">
          <SectionHead
            icon={KeyRound}
            title="Access tokens"
            action={
              rotateConfirm ? (
                <span className="flex gap-1">
                  <Button variant="destructive" size="sm" disabled={rotating} onClick={rotate}>
                    {rotating ? "Rotating..." : "Rotate both tokens"}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={rotating} onClick={() => setRotateConfirm(false)}>
                    Cancel
                  </Button>
                </span>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setRotateConfirm(true)}>
                  Rotate both tokens
                </Button>
              )
            }
          >
            Server code reads <code className="font-mono text-[12px]">RUNWAY_SERVICE_TOKEN</code> from its environment. Browsers
            get a public token from <code className="font-mono text-[12px]">/_runway/config</code>.
          </SectionHead>
          {rotateConfirm && (
            <p className="mb-3 rounded-control border border-hold/40 bg-hold/10 px-3 py-2 text-[12.5px] text-foreground">
              Rotating replaces both the secret and publishable tokens. Running deployments keep the old
              secret until redeployed.
            </p>
          )}
          {secret && (
            <div className="rounded-control border border-hold/40 bg-hold/10 p-3">
              <p className="text-[12.5px] text-foreground">
                New secret, shown once. Redeploy so running deployments pick it up: they keep the old one, which no longer works.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{secret}</code>
                <CopyButton value={secret} label="Copy secret" />
              </div>
            </div>
          )}
          <CardFooter doc={`${DOCS}/service-plane.md`} docLabel="How to call the services" />
        </Card>
      )}
    </div>
  );
}

function Primitive({
  id,
  meta,
  service,
  reload,
}: {
  id: string;
  meta: (typeof KINDS)[number];
  service: Service | undefined;
  reload: () => Promise<void>;
}) {
  const { kind, title, icon, pitch, noun } = meta;
  const [busy, setBusy] = useState(false);
  const [purging, setPurging] = useState(false);
  const [typed, setTyped] = useState("");
  const active = service?.status === "active";
  const count = service?.usage.objects ?? service?.usage.keys ?? 0;

  async function run(action: () => Promise<unknown>, done: string, tone: "go" | "off" = "go") {
    setBusy(true);
    try {
      await action();
      toast(done, tone);
      setPurging(false);
      setTyped("");
      await reload();
    } catch (e) {
      toast(message(e), "stop");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <SectionHead
        icon={icon}
        title={title}
        action={
          active ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`Turn off ${title}`}
              onClick={() => run(() => api.disableService(id, kind), `${title} turned off, data kept`, "off")}
            >
              Turn off
            </Button>
          ) : (
            <Button size="sm" disabled={busy} aria-label={`Turn on ${title}`} onClick={() => run(() => api.enableService(id, kind), `${title} is on`)}>
              Turn on
            </Button>
          )
        }
      >
        {pitch}
      </SectionHead>

      {service && (
        <>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
            <span className="inline-flex items-center gap-2 font-medium">
              <Lamp tone={active ? "go" : "off"} size={7} />
              {active ? "On" : "Off, data kept"}
            </span>
            <span className="tabular text-muted-foreground">
              {count.toLocaleString()} {noun}
              {count === 1 ? "" : "s"}, {fmtBytes(service.usage.bytes ?? 0)}
            </span>
          </div>
          <Browser id={id} kind={kind} noun={noun} icon={icon} onChange={reload} />
          <CardFooter>
            {purging ? (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => api.disableService(id, kind, true), `${title} data deleted`, "off");
                }}
              >
                <Input
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={`Type ${kind} to confirm`}
                  className="h-8 w-44"
                />
                <Button type="submit" variant="destructive" size="sm" disabled={busy || typed !== kind} aria-label={`Delete all ${title} data`}>
                  Delete all data
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPurging(false)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <Button variant="ghost" size="sm" aria-label={`Delete all ${title} data`} onClick={() => setPurging(true)}>
                Delete all data
              </Button>
            )}
          </CardFooter>
        </>
      )}
    </Card>
  );
}

function Browser({
  id,
  kind,
  noun,
  icon,
  onChange,
}: {
  id: string;
  kind: Kind;
  noun: string;
  icon: typeof Database;
  onChange: () => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [prefix, setPrefix] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState("");
  const [removing, setRemoving] = useState("");
  const seqRef = useRef(0);

  const load = useCallback(
    async (p: string) => {
      const seq = ++seqRef.current;
      try {
        const next =
          kind === "blob"
            ? (await api.blobObjects(id, p)).objects.map((o) => ({
                id: o.id,
                key: o.name ? `${o.key} (${o.name})` : o.key,
                size: o.size,
                type: o.content_type,
                at: o.created_at,
              }))
            : (await api.kvEntries(id, p)).entries.map((e) => ({
                id: e.key,
                key: e.key,
                size: e.size,
                type: e.contentType,
                at: e.updatedAt,
              }));
        if (seq !== seqRef.current) return;
        setRows(next);
        setError("");
      } catch (e) {
        if (seq !== seqRef.current) return;
        setError(message(e));
      }
    },
    [id, kind],
  );
  useEffect(() => {
    load("");
  }, [load]);

  async function remove(objectId: string) {
    if (removing) return;
    setRemoving(objectId);
    try {
      await api.deleteBlobObject(id, objectId);
      setConfirming("");
      toast("File deleted", "off");
      await load(prefix);
      onChange();
    } catch (e) {
      toast(message(e), "stop");
    } finally {
      setRemoving("");
    }
  }

  if (error) {
    return (
      <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-stop">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{error}</span>
        <Button variant="outline" size="sm" onClick={() => load(prefix)}>
          Retry
        </Button>
      </div>
    );
  }
  if (!rows) return <Skeleton className="mt-4 h-24" />;
  if (rows.length === 0 && !prefix) {
    return (
      <EmptyState
        icon={icon}
        className="mt-4 py-8"
        title={kind === "blob" ? "No files yet" : "No keys yet"}
        hint={
          kind === "blob"
            ? "Your app uploads with PUT /_runway/blob. Redeploy first if it was live before you turned this on."
            : "Your app writes with PUT /_runway/kv/<key>. Redeploy first if it was live before you turned this on."
        }
      />
    );
  }

  return (
    <div className="mt-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          load(prefix);
        }}
      >
        <Input
          value={prefix}
          onChange={(e) => {
            setPrefix(e.target.value);
            if (!e.target.value) load("");
          }}
          placeholder="Starts with, e.g. public/"
          className="h-8 font-mono text-[12.5px]"
        />
        <Button type="submit" variant="outline" size="sm">
          Filter
        </Button>
        <Button type="button" variant="ghost" size="icon" aria-label="Refresh" onClick={() => load(prefix)}>
          <RefreshCw />
        </Button>
      </form>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No {noun}s start with that.</p>
      ) : (
        <ul className="mt-2 max-h-80 divide-y divide-border overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-[12.5px]" title={r.key}>
                  {r.key}
                </p>
                <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                  {fmtBytes(r.size)}, {r.type}, <TimeAgo at={r.at} />
                </p>
              </div>
              {kind === "blob" &&
                (confirming === r.id ? (
                  <span className="flex shrink-0 gap-1">
                    <Button variant="destructive" size="sm" disabled={removing === r.id} onClick={() => remove(r.id)}>
                      {removing === r.id ? "Deleting..." : "Delete"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming("")}>
                      Keep
                    </Button>
                  </span>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(r.id)}>
                    Delete
                  </Button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {rows.length === 100 && (
        <p className="mt-2 text-[12px] text-faint">Showing the first 100. Filter to narrow it down.</p>
      )}
    </div>
  );
}
