import { api } from "@/lib/api";
import { Lamp, Wordmark, type Tone } from "@/components/brand";
import { EmptyState, Skeleton } from "@/components/ui";
import { Bell } from "@/components/icons";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

type EnvStatus = {
  name: string;
  slug: string;
  status: "operational" | "degraded" | "outage" | "unknown";
  uptime_30d: number;
  since: string;
};

type StatusData = {
  name: string;
  description?: string;
  status: string;
  environments: EnvStatus[];
  updated_at: string;
};

const BANNER: Record<string, { text: string; tone: Tone }> = {
  operational: { text: "All systems operational", tone: "go" },
  degraded: { text: "Partially degraded", tone: "hold" },
  outage: { text: "Service disruption", tone: "stop" },
  unknown: { text: "Status unknown", tone: "off" },
};

const ENV_META: Record<string, { label: string; tone: Tone; bar: string }> = {
  operational: { label: "Operational", tone: "go", bar: "bg-go" },
  degraded: { label: "Degraded", tone: "hold", bar: "bg-hold" },
  outage: { label: "Outage", tone: "stop", bar: "bg-stop" },
  unknown: { label: "Unknown", tone: "off", bar: "bg-faint" },
};

export default function StatusPage() {
  const { slug } = useParams<{ slug: string }>();
  const [data, setData] = useState<StatusData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!slug) return;
    const pull = () =>
      api
        .statusPage(slug)
        .then((d) => setData(d as StatusData))
        .catch((e) => setError(e instanceof Error ? e.message : "unavailable"));
    pull();
    const t = setInterval(pull, 30_000);
    return () => clearInterval(t);
  }, [slug]);

  const banner = BANNER[data?.status ?? "unknown"] ?? BANNER.unknown;

  return (
    <div className="min-h-screen bg-canvas px-4 py-10 text-foreground sm:py-16">
      <div className="mx-auto w-full max-w-[680px]">
        <header className="mb-6 flex items-center justify-between gap-4">
          <Wordmark className="text-[18px]" />
          <span className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
            <Lamp tone="go" size={13} pulse />
            Live, refreshes every 30s
          </span>
        </header>

        {error && (
          <EmptyState icon={Bell} title="Status page unavailable" hint={error} />
        )}
        {!data && !error && <Skeleton className="h-44 rounded-panel" />}

        {data && (
          <>
            <section className="surface mb-6 rounded-panel p-6 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-muted-foreground">{data.name}</div>
                  <h1 className="page-title mt-1.5 flex items-center gap-3 text-[26px] leading-tight sm:text-[30px]">
                    <Lamp tone={banner.tone} size={22} />
                    {banner.text}
                  </h1>
                  {data.description && (
                    <p className="mt-2 max-w-lg text-[13.5px] text-muted-foreground">{data.description}</p>
                  )}
                </div>
                <span className="font-mono text-[11.5px] text-muted-foreground">
                  Updated {new Date(data.updated_at).toLocaleTimeString()}
                </span>
              </div>
            </section>

            <section className="surface overflow-hidden rounded-panel" aria-label="Environments">
              <div className="flex items-center justify-between border-b border-border px-5 py-3">
                <h2 className="text-[14px] font-semibold">Environments</h2>
                <span className="text-[12px] text-muted-foreground">Last 30 days</span>
              </div>
              {data.environments.length === 0 ? (
                <p className="px-5 py-10 text-center text-[13.5px] text-muted-foreground">
                  No environments reporting yet.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.environments.map((e) => {
                    const meta = ENV_META[e.status] ?? ENV_META.unknown;
                    const pct = Math.max(0, Math.min(100, e.uptime_30d));
                    // Up with zero samples means nothing was measured, not 0%.
                    const measured = pct > 0 || e.status !== "operational";
                    return (
                      <li key={e.slug} className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(140px,1fr)_auto]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5">
                            <Lamp tone={meta.tone} size={14} />
                            <span className="truncate text-[14px] font-medium">{e.name}</span>
                          </div>
                          <div className="mt-0.5 pl-[17px] text-[12px] text-muted-foreground">{meta.label}</div>
                        </div>
                        <div className="hidden sm:block">
                          {measured && (
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                              <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          {measured ? (
                            <>
                              <div className="figure text-[20px] leading-none">{pct.toFixed(1)}%</div>
                              <div className="mt-1 text-[12px] text-muted-foreground">uptime</div>
                            </>
                          ) : (
                            <div className="text-[13px] text-muted-foreground">No history yet</div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <p className="mt-8 text-center text-[12px] text-muted-foreground">
              Powered by <span className="font-medium text-foreground">Runway</span>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
