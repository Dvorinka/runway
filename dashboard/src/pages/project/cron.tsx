import { api, type CronJob } from "@/lib/api";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Button, EmptyState, Input } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Clock } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

export function Cron({ id }: { id: string }) {
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState("");
  const [branch, setBranch] = useState("main");
  const [error, setError] = useState("");

  const load = () => api.cron(id).then((r) => setJobs(r.cron_jobs)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.createCron(id, { name, schedule, branch });
      setName("");
      setSchedule("");
      toast("Cron schedule added", "go");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <form onSubmit={add} className="surface grid grid-cols-1 gap-2 rounded-panel p-3 sm:grid-cols-[1fr_1fr_120px_auto]">
        <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Input
          placeholder="every 30 minutes"
          value={schedule}
          onChange={(e) => setSchedule(e.target.value)}
          required
          title="every N minutes, every N hours, */N * * * *, or bare minutes"
        />
        <Input placeholder="branch" value={branch} onChange={(e) => setBranch(e.target.value)} className="font-mono" />
        <Button type="submit" size="sm">
          Add
        </Button>
      </form>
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
          hint="Schedule deployments of a branch on an interval."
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
                  <span className="font-mono">{j.branch}</span>
                  <span>
                    {j.enabled ? "Active" : "Paused"}, next{" "}
                    {j.next_run_at ? new Date(j.next_run_at).toLocaleString() : "unscheduled"}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => api.patchCron(id, j.id, !j.enabled).then(load).catch(() => {})}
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
