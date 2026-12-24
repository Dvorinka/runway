import { api, type CronJob } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Button, ComboBox, CopyButton, EmptyState, Input, Segmented, TimeAgo } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Clock } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

const METHODS = ["POST", "GET", "PUT", "PATCH", "DELETE"];

export function Cron({ id }: { id: string }) {
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState("");
  const [branch, setBranch] = useState("main");
  const [kind, setKind] = useState<"deploy" | "http">("deploy");
  const [httpPath, setHttpPath] = useState("");
  const [httpMethod, setHttpMethod] = useState("POST");
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  const [error, setError] = useState("");

  const load = () => api.cron(id).then((r) => setJobs(r.cron_jobs)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setCreated(null);
    try {
      const job = await api.createCron(
        id,
        kind === "http"
          ? { name, schedule, kind, http_path: httpPath, http_method: httpMethod }
          : { name, schedule, kind, branch },
      );
      if (job.secret) setCreated({ name, secret: job.secret });
      setName("");
      setSchedule("");
      setHttpPath("");
      toast("Cron job added", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  const failed = (err: unknown) => toast(err instanceof Error ? err.message : "failed", "stop");

  return (
    <div className="max-w-3xl space-y-4">
      <form onSubmit={add} className="surface grid gap-3 rounded-panel p-3.5">
        <Segmented
          label="What the job does"
          className="justify-self-start"
          value={kind}
          onChange={setKind}
          options={[
            { value: "deploy", label: "Redeploy a branch" },
            { value: "http", label: "Call an endpoint" },
          ]}
        />
        <div
          className={cn(
            "grid grid-cols-1 gap-2",
            kind === "http" ? "sm:grid-cols-[1fr_1fr_110px_1fr_auto]" : "sm:grid-cols-[1fr_1fr_140px_auto]",
          )}
        >
          <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input
            placeholder="every 30 minutes"
            aria-label="Schedule"
            value={schedule}
            onChange={(e) => setSchedule(e.target.value)}
            required
            title="every N minutes, every N hours, */N * * * *, or bare minutes"
          />
          {kind === "http" ? (
            <>
              <ComboBox
                value={httpMethod}
                onChange={setHttpMethod}
                options={METHODS.map((m) => ({ value: m, label: m }))}
              />
              <Input
                placeholder="/api/cron"
                aria-label="Path on this project"
                value={httpPath}
                onChange={(e) => setHttpPath(e.target.value)}
                pattern="/.*"
                title="A path on this project, starting with /"
                className="font-mono"
                required
              />
            </>
          ) : (
            <Input
              placeholder="branch"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="font-mono"
            />
          )}
          <Button type="submit" className="h-9">
            Add
          </Button>
        </div>
      </form>

      {created && (
        <div className="rounded-panel border border-hold/40 bg-hold/10 p-3.5">
          <p className="text-[13px]">
            Signing secret for <span className="font-medium">{created.name}</span>, shown once. Your endpoint checks it
            against the <code className="font-mono text-[12px]">X-Runway-Cron-Signature</code> header.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{created.secret}</code>
            <CopyButton value={created.secret} label="Copy signing secret" />
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {[
          ["15 min", "every 15 minutes"],
          ["Hourly", "every 1 hours"],
          ["Every 6h", "every 6 hours"],
          ["Daily", "every 24 hours"],
        ].map(([label, s]) => (
          <button
            key={s}
            type="button"
            onClick={() => setSchedule(s)}
            className={cn(
              "inline-flex h-7 items-center rounded-full px-2.5 text-[12px] transition-colors",
              schedule === s
                ? "bg-foreground text-background"
                : "surface text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <Err msg={error} />
      {jobs.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="No cron jobs yet"
          hint="Rebuild a site every night, or have Runway call one of your endpoints on a schedule."
        />
      ) : (
        <ul className="surface divide-y divide-border overflow-hidden rounded-panel">
          {jobs.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Lamp tone={j.enabled ? "go" : "off"} size={7} />
                  <span className="text-[13.5px] font-medium">{j.name}</span>
                  <code className="rounded-chip bg-raised px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground">
                    {j.schedule}
                  </code>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 pl-[17px] text-[12px] text-muted-foreground">
                  <span className="font-mono">{j.kind === "http" ? `${j.http_method} ${j.http_path}` : j.branch}</span>
                  <span>
                    {j.enabled ? "Active" : "Paused"}, next{" "}
                    {j.next_run_at ? new Date(j.next_run_at).toLocaleString() : "unscheduled"}
                  </span>
                  {j.last_run_at && (
                    <span>
                      ran <TimeAgo at={j.last_run_at} />
                    </span>
                  )}
                  {j.last_error ? (
                    <span className="text-stop">Failed: {j.last_error}</span>
                  ) : (
                    j.last_status && <span>{j.last_status === "deployed" ? "Deployed" : `Returned ${j.last_status}`}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => api.patchCron(id, j.id, !j.enabled).then(load).catch(failed)}
                >
                  {j.enabled ? "Pause" : "Enable"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    api
                      .deleteCron(id, j.id)
                      .then(() => {
                        toast("Cron job deleted", "off");
                        load();
                      })
                      .catch(failed)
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
