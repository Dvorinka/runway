import { api, type Project } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { Lamp, type Tone } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Sparkline } from "@/components/viz/Sparkline";
import { Card, SectionHead, Segmented, Skeleton } from "@/components/ui";
import { Gauge } from "@/components/icons";
import { useEffect, useState } from "react";
import { Err } from "./shared";

// p75 thresholds → green / amber / red (Core Web Vitals ratings).
export const VITALS: {
  key: "lcp" | "fcp" | "inp" | "cls" | "ttfb";
  label: string;
  good: number;
  poor: number;
  fmt: (v: number) => string;
}[] = [
  { key: "lcp", label: "LCP", good: 2500, poor: 4000, fmt: (v) => (v / 1000).toFixed(2) + " s" },
  { key: "inp", label: "INP", good: 200, poor: 500, fmt: (v) => Math.round(v) + " ms" },
  { key: "cls", label: "CLS", good: 0.1, poor: 0.25, fmt: (v) => v.toFixed(2) },
  { key: "fcp", label: "FCP", good: 1800, poor: 3000, fmt: (v) => (v / 1000).toFixed(2) + " s" },
  { key: "ttfb", label: "TTFB", good: 800, poor: 1800, fmt: (v) => Math.round(v) + " ms" },
];

const VITAL_NAMES: Record<(typeof VITALS)[number]["key"], string> = {
  lcp: "Largest Contentful Paint",
  inp: "Interaction to Next Paint",
  cls: "Cumulative Layout Shift",
  fcp: "First Contentful Paint",
  ttfb: "Time to First Byte",
};

function vitalRating(val: number | undefined, good: number, poor: number): { tone: Tone; word: string; cls: string } {
  if (val == null) return { tone: "off", word: "No data", cls: "text-muted-foreground" };
  if (val <= good) return { tone: "go", word: "Good", cls: "text-go" };
  if (val <= poor) return { tone: "hold", word: "Needs work", cls: "text-hold" };
  return { tone: "stop", word: "Poor", cls: "text-stop" };
}

export function Speed({ id, project: parentProject }: { id: string; project?: Project }) {
  const { data: fetchedProject } = useCached(
    !parentProject ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const project = parentProject ?? fetchedProject;
  const [enabled, setEnabled] = useState(false);
  const [days, setDays] = useState<"7" | "30" | "90">("7");
  const { data, error: loadErr } = useCached(
    `/api/v1/projects/${id}/speed?days=${days}`,
    () => api.speedInsights(id, Number(days)),
    { ttl: 15_000 },
  );
  const [error, setError] = useState("");

  useEffect(() => {
    const s = (project?.config?.speed_insights ?? {}) as { enabled?: boolean };
    setEnabled(!!s.enabled);
  }, [project]);

  async function toggle() {
    const next = !enabled;
    setEnabled(next);
    setError("");
    try {
      await api.patchProject(id, { config: { speed_insights: { enabled: next } } });
      toast(next ? "Speed insights enabled" : "Speed insights disabled", "go");
    } catch (e) {
      setEnabled(!next);
      setError(e instanceof Error ? e.message : "save failed");
    }
  }

  if (!project && !data) return <Skeleton className="h-40 rounded-panel" />;

  const peakLcp = data?.paths.length ? Math.max(2500, ...data.paths.map((p) => p.lcp ?? 0)) : 4000;

  return (
    <div className="max-w-3xl space-y-6">
      <Card className="p-5">
        <SectionHead
          icon={Gauge}
          title="Speed insights"
          action={
            <div className="flex items-center gap-3">
              <Segmented
                label="Window"
                value={days}
                onChange={setDays}
                options={[
                  { value: "7", label: "7 days" },
                  { value: "30", label: "30 days" },
                  { value: "90", label: "90 days" },
                ]}
              />
              <button
                type="button"
                onClick={toggle}
                role="switch"
                aria-checked={enabled}
                aria-label="Enable speed insights"
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                  enabled ? "bg-go" : "bg-muted"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                    enabled ? "left-[18px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>
          }
        >
          Real-user Core Web Vitals collected by a ~1 KB script injected into every HTML page on the next static deploy. Data stays on your instance.
        </SectionHead>
        <Err msg={error || loadErr?.message || ""} />
      </Card>

      {enabled && (data?.views ?? 0) === 0 && (
        <Card className="plate p-6 text-center text-[13.5px] text-muted-foreground">
          No telemetry yet in the last {days} days. Redeploy to inject the beacon and visits will report automatically.
        </Card>
      )}

      {enabled && (data?.views ?? 0) > 0 && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {VITALS.map((v) => {
              const val = data!.p75[v.key];
              const rating = vitalRating(val, v.good, v.poor);
              const ceiling = v.poor * 1.4;
              const goodW = (v.good / ceiling) * 100;
              const poorW = ((v.poor - v.good) / ceiling) * 100;
              const marker = val != null ? Math.min(98, Math.max(2, (val / ceiling) * 100)) : null;

              return (
                <Card key={v.key} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-medium text-foreground">{VITAL_NAMES[v.key]}</div>
                      <div className="font-mono text-[11px] text-faint">{v.label} p75</div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium">
                      <Lamp tone={rating.tone} size={6} />
                      <span className={rating.cls}>{rating.word}</span>
                    </span>
                  </div>
                  <p className={`designator mt-3 text-[30px] ${rating.cls}`}>
                    {val == null ? "–" : v.fmt(val)}
                  </p>
                  <div className="relative mt-3 h-1.5 w-full overflow-visible rounded-full bg-sunken">
                    <div className="flex h-full w-full overflow-hidden rounded-full opacity-75">
                      <span className="h-full bg-go/65" style={{ width: `${goodW}%` }} />
                      <span className="h-full bg-hold/65" style={{ width: `${poorW}%` }} />
                      <span className="h-full flex-1 bg-stop/65" />
                    </div>
                    {marker !== null && (
                      <span
                        aria-hidden
                        className="absolute top-1/2 h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card"
                        style={{ left: `${marker}%` }}
                      />
                    )}
                  </div>
                </Card>
              );
            })}
          </div>

          {data!.series.length > 1 && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[14px] font-semibold">LCP trend (p75)</h3>
                <span className="font-mono text-[12px] text-muted-foreground">
                  {data!.views.toLocaleString()} samples
                </span>
              </div>
              <Sparkline
                points={data!.series.map((s) => ({
                  label: s.day,
                  value: s.lcp ?? null,
                }))}
                color="var(--rw-go)"
                format={(v) => `${(v / 1000).toFixed(2)} s`}
                height={54}
                label="p75 LCP over time"
              />
            </Card>
          )}

          {data!.paths.length > 0 && (
            <Card className="overflow-hidden rounded-panel">
              <div className="flex items-center justify-between border-b border-border px-5 py-3">
                <h3 className="text-[14px] font-semibold">Top paths</h3>
                <span className="text-[12px] text-muted-foreground">p75 LCP</span>
              </div>
              <ul className="divide-y divide-border">
                {data!.paths.map((p) => {
                  const rating = vitalRating(p.lcp, 2500, 4000);
                  const barW = p.lcp != null ? Math.min(100, (p.lcp / peakLcp) * 100) : 0;
                  return (
                    <li key={p.path} className="relative flex items-center justify-between gap-4 px-5 py-3 text-[13px]">
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-y-0 left-0 bg-foreground/[0.03]"
                        style={{ width: `${barW}%` }}
                      />
                      <span className="relative flex min-w-0 items-center gap-2.5">
                        <Lamp tone={rating.tone} size={6} />
                        <span className="truncate font-mono text-[12.5px]">{p.path}</span>
                      </span>
                      <span className="relative flex shrink-0 items-center gap-4 font-mono text-[12px] tabular">
                        <span className={rating.cls}>
                          {p.lcp != null ? `${(p.lcp / 1000).toFixed(2)} s` : "–"}
                        </span>
                        <span className="w-20 text-right text-muted-foreground">
                          {p.views.toLocaleString()} views
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
