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

const BANNER: Record<string, { text: string; tone: Tone; cls: string }> = {
  operational: { text: "All systems operational", tone: "go", cls: "text-go" },
  degraded: { text: "Partially degraded", tone: "hold", cls: "text-hold" },
  outage: { text: "Service disruption", tone: "stop", cls: "text-stop" },
  unknown: { text: "Status unknown", tone: "off", cls: "text-[#8d98a9]" },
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
            <Lamp tone="go" size={6} pulse />
            Live, refreshes every 30s
          </span>
        </header>

        {error && (
          <EmptyState icon={Bell} title="Status page unavailable" hint={error} />
        )}
        {!data && !error && <Skeleton className="h-44 rounded-panel" />}

        {data && (
          <>
            <section className="asphalt relative mb-6 overflow-hidden rounded-panel p-6 shadow-panel sm:p-7">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(85%_80%_at_100%_0%,rgb(61_220_139/0.12),transparent_65%)]"
              />
              <div className="relative flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[#aeb8c5]">{data.name}</div>
                  <h1 className={`title-condensed mt-1.5 flex items-center gap-3 text-[28px] leading-tight sm:text-[32px] ${banner.cls}`}>
                    <Lamp tone={banner.tone} size={10} pulse={data.status === "operational"} />
                    {banner.text}
                  </h1>
                  {data.description && (
                    <p className="mt-2 max-w-lg text-[13.5px] text-[#8d98a9]">{data.description}</p>
                  )}
                </div>
                <span className="font-mono text-[11.5px] text-[#8d98a9]">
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
                <p className="plate px-5 py-10 text-center text-[13.5px] text-muted-foreground">
                  No environments reporting yet.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.environments.map((e) => {
                    const meta = ENV_META[e.status] ?? ENV_META.unknown;
                    const pct = Math.max(0, Math.min(100, e.uptime_30d));
                    return (
                      <li key={e.slug} className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(140px,1fr)_auto]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5">
                            <Lamp tone={meta.tone} size={7} />
                            <span className="truncate text-[14px] font-medium">{e.name}</span>
                            <span className="font-mono text-[11.5px] text-faint">{e.slug}</span>
                          </div>
                          <div className="mt-0.5 pl-[17px] text-[12px] text-muted-foreground">{meta.label}</div>
                        </div>
                        <div className="hidden sm:block">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                            <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="designator text-[22px] leading-none">{pct.toFixed(1)}%</div>
                          <div className="mt-1 text-[11px] text-faint">uptime</div>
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
