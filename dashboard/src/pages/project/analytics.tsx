import { api, type Project } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { toast } from "@/components/Toast";
import { Button, Card, CardFooter, ComboBox, Field, Input, SectionHead, Segmented, Skeleton } from "@/components/ui";
import { BarChart3, SquareTerminal } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { DOCS, Err } from "./shared";

export type AnalyticsProvider = "none" | "umami" | "rybbit" | "plausible" | "custom";

// Mirrors validate_analytics_config in crates/api — the API is the real
// gate; this is for immediate feedback. Custom snippets may contain
// <script> tags only (project writers already control deployed code;
// non-script markup like forms/meta-refresh is refused server-side).
const SCRIPT_BLOCK = /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>/gi;

export function customSnippetError(custom: string): string {
  const s = custom.trim();
  if (!s) return "";
  if (s.length > 16 * 1024) return "Snippet exceeds 16 KiB.";
  if (s.replace(SCRIPT_BLOCK, "").trim()) {
    return "Only <script> tags are allowed — no other HTML.";
  }
  return "";
}

export function buildSnippet(p: AnalyticsProvider, fields: { siteId: string; src: string; domain: string; custom: string }): string {
  switch (p) {
    case "umami":
      return `<script defer src="${fields.src || "https://cloud.umami.is/script.js"}" data-website-id="${fields.siteId}"></script>`;
    case "rybbit":
      return `<script defer src="${fields.src || "https://app.rybbit.io/api/script.js"}" data-site-id="${fields.siteId}"></script>`;
    case "plausible":
      return `<script defer data-domain="${fields.domain}" src="https://plausible.io/js/script.js"></script>`;
    case "custom":
      return fields.custom.trim();
    default:
      return "";
  }
}

type SeriesPoint = { day: string; views: number; visitors: number };

function AnalyticsChart({ series }: { series: SeriesPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (series.length === 0) return null;
  const maxViews = Math.max(1, ...series.map((s) => s.views));
  const fmtDay = (d: string) => {
    const dt = new Date(`${d}T00:00:00Z`);
    return isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  };
  const n = series.length;
  const xAt = (i: number) => (n === 1 ? 50 : ((i + 0.5) / n) * 100);
  const visitorPts = series.map((s, i) => `${xAt(i)},${96 - (s.visitors / maxViews) * 86}`).join(" ");
  const h = hover !== null ? series[hover] : null;
  const hPct = hover !== null ? xAt(hover) : 0;

  return (
    <figure className="mt-5">
      <div className="mb-2 flex items-center justify-between text-[12px] text-muted-foreground">
        <span>Traffic over time</span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-taxi/60" />
            Pageviews
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-go" />
            Visitors
          </span>
        </span>
      </div>
      <div
        className="plate relative h-40 rounded-card border border-border px-2 pb-2 pt-3"
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label="Pageviews and visitors over time"
      >
        <div className="relative flex h-full items-end gap-1">
          {series.map((s, i) => (
            <div
              key={s.day}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
              onPointerEnter={() => setHover(i)}
            >
              <div
                className={cn(
                  "w-full rounded-t-[3px] bg-taxi/45 transition-opacity",
                  hover !== null && hover !== i && "opacity-45",
                )}
                style={{ height: `${Math.max(4, (s.views / maxViews) * 100)}%` }}
              />
            </div>
          ))}
          {series.length > 1 && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              <polyline
                points={visitorPts}
                fill="none"
                stroke="var(--rw-go)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          )}
        </div>
        {h && (
          <div
            className={cn(
              "pointer-events-none absolute bottom-full z-20 mb-1.5 whitespace-nowrap rounded-[6px] bg-primary px-2.5 py-1.5 text-[11.5px] text-primary-foreground shadow-float",
              hPct > 70 ? "-translate-x-full" : hPct < 30 ? "" : "-translate-x-1/2",
            )}
            style={{ left: `${hPct}%` }}
          >
            <div className="mb-0.5 opacity-75">{fmtDay(h.day)}</div>
            <div className="flex justify-between gap-4">
              <span>Pageviews</span>
              <span className="font-mono font-semibold tabular">{h.views.toLocaleString()}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span>Visitors</span>
              <span className="font-mono font-semibold tabular">{h.visitors.toLocaleString()}</span>
            </div>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[11px] text-faint">
        <span>{fmtDay(series[0].day)}</span>
        <span>{fmtDay(series[series.length - 1].day)}</span>
      </div>
    </figure>
  );
}

function RankedTable({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; count: number }[];
}) {
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="surface overflow-hidden rounded-card">
      <div className="border-b border-border px-4 py-2.5 text-[12.5px] font-medium text-muted-foreground">
        {title}
      </div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.label} className="relative flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-0 bg-foreground/[0.035]"
              style={{ width: `${(r.count / max) * 100}%` }}
            />
            <span className="relative min-w-0 truncate font-mono text-[12.5px]">{r.label}</span>
            <span className="relative shrink-0 font-mono text-[12px] text-muted-foreground tabular">
              {r.count.toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WebAnalytics({ id, project: parentProject }: { id: string; project?: Project }) {
  const { data: fetchedProject } = useCached(
    !parentProject ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const project = parentProject ?? fetchedProject;
  const [enabled, setEnabled] = useState(false);
  const [days, setDays] = useState<"7" | "30" | "90">("7");
  const { data, error: loadErr } = useCached(
    `/api/v1/projects/${id}/analytics?days=${days}`,
    () => api.webAnalytics(id, Number(days)),
    { ttl: 15_000 },
  );
  const [error, setError] = useState("");

  useEffect(() => {
    const a = (project?.config?.web_analytics ?? {}) as { enabled?: boolean };
    setEnabled(!!a.enabled);
  }, [project]);

  async function toggle() {
    const next = !enabled;
    setEnabled(next);
    setError("");
    try {
      await api.patchProject(id, { config: { web_analytics: { enabled: next } } });
      toast(next ? "Web analytics enabled" : "Web analytics disabled", "go");
    } catch (e) {
      setEnabled(!next);
      setError(e instanceof Error ? e.message : "save failed");
    }
  }

  const toggleCls = (on: boolean) =>
    `relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-go" : "bg-muted"}`;
  const knob = (on: boolean) =>
    `absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`;

  const avgPerDay = data && data.days ? Math.round(data.views / data.days) : 0;

  return (
    <Card className="p-5">
      <SectionHead
        icon={BarChart3}
        title="Web analytics"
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
              aria-label="Enable analytics"
              className={toggleCls(enabled)}
            >
              <span className={knob(enabled)} />
            </button>
          </div>
        }
      >
        Built-in, privacy-preserving analytics for pageviews, visitors, referrers, and custom events via{" "}
        <code className="font-mono">window.rw.event()</code>. Daily-rotating visitor hash; no cookies or raw IPs stored.
      </SectionHead>

      {data && data.views > 0 && (
        <div className="space-y-4">
          <dl className="surface grid grid-cols-3 divide-x divide-border overflow-hidden rounded-panel">
            <div className="px-4 py-3.5">
              <dt className="text-[12px] text-muted-foreground">Pageviews</dt>
              <dd className="designator mt-1 text-[28px]">{data.views.toLocaleString()}</dd>
            </div>
            <div className="px-4 py-3.5">
              <dt className="text-[12px] text-muted-foreground">Visitors</dt>
              <dd className="designator mt-1 text-[28px]">{data.visitors.toLocaleString()}</dd>
            </div>
            <div className="px-4 py-3.5">
              <dt className="text-[12px] text-muted-foreground">Daily average</dt>
              <dd className="designator mt-1 text-[28px]">{avgPerDay.toLocaleString()}</dd>
            </div>
          </dl>

          <AnalyticsChart series={data.series} />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <RankedTable title="Top pages" rows={data.pages.map((p) => ({ label: p.path, count: p.views }))} />
            <RankedTable title="Referrers" rows={data.referrers.map((r) => ({ label: r.host, count: r.views }))} />
          </div>
          <RankedTable title="Custom events" rows={data.events.map((e) => ({ label: e.name, count: e.count }))} />
        </div>
      )}
      {data && data.views === 0 && enabled && (
        <p className="plate rounded-card border border-dashed border-rule-strong px-4 py-6 text-center text-[13px] text-muted-foreground">
          No pageviews yet in the last {days} days. The beacon activates on the next deploy.
        </p>
      )}
      <Err msg={error || loadErr?.message || ""} />
    </Card>
  );
}

export function Analytics({ id, project: parentProject }: { id: string; project?: Project }) {
  const { data: fetchedProject } = useCached(
    !parentProject ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const project = parentProject ?? fetchedProject;
  const [provider, setProvider] = useState<AnalyticsProvider>("none");
  const [siteId, setSiteId] = useState("");
  const [src, setSrc] = useState("");
  const [domain, setDomain] = useState("");
  const [custom, setCustom] = useState("");
  const [gsc, setGsc] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!project) return;
    const a = (project.config?.analytics ?? {}) as Record<string, string>;
    setProvider((a.provider as AnalyticsProvider) ?? "none");
    setSiteId(a.site_id ?? "");
    setSrc(a.src ?? "");
    setDomain(a.domain ?? "");
    setCustom(a.custom ?? "");
    setGsc(a.gsc ?? "");
  }, [project]);

  const snippet = buildSnippet(provider, { siteId, src, domain, custom });
  const snippetError = provider === "custom" ? customSnippetError(custom) : "";
  const meta = gsc.trim() ? `<meta name="google-site-verification" content="${gsc.trim()}">` : "";
  const needsFields =
    ((provider === "umami" || provider === "rybbit") && !siteId) ||
    (provider === "plausible" && !domain) ||
    (provider === "custom" && !custom.trim());

  async function save() {
    setError("");
    setSaved(false);
    try {
      await api.patchProject(id, {
        config: {
          analytics: { provider, site_id: siteId, src, domain, custom, gsc },
          analytics_snippet: provider === "none" ? null : snippet,
          analytics_meta: meta || null,
        },
      });
      setSaved(true);
      toast("Analytics snippet saved", "go");
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "save failed");
    }
  }

  if (!project) return <Skeleton className="h-40 rounded-panel" />;

  return (
    <div className="max-w-3xl space-y-6">
      <WebAnalytics id={id} project={project} />
      <Card className="p-5">
        <SectionHead icon={SquareTerminal} title="Third-party snippet">
          Injects a tracking snippet into every HTML page on the next static deploy.
          Works with Umami, Rybbit, Plausible, or a custom script tag.
        </SectionHead>
        <div className="grid grid-cols-1 gap-3">
          <Field label="Provider">
            <ComboBox
              value={provider}
              onChange={(v) => setProvider(v as AnalyticsProvider)}
              options={[
                { value: "none", label: "Disabled" },
                { value: "umami", label: "Umami" },
                { value: "rybbit", label: "Rybbit" },
                { value: "plausible", label: "Plausible" },
                { value: "custom", label: "Custom snippet" },
              ]}
              placeholder="Analytics…"
            />
          </Field>
          {(provider === "umami" || provider === "rybbit") && (
            <>
              <Field label={provider === "umami" ? "Website ID" : "Site ID"}>
                <Input
                  placeholder={provider === "umami" ? "Website ID" : "Site ID"}
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                />
              </Field>
              <Field label="Script URL">
                <Input
                  placeholder={
                    provider === "umami"
                      ? "https://cloud.umami.is/script.js"
                      : "https://app.rybbit.io/api/script.js"
                  }
                  value={src}
                  onChange={(e) => setSrc(e.target.value)}
                />
              </Field>
            </>
          )}
          {provider === "plausible" && (
            <Field label="Domain">
              <Input
                placeholder="example.com"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
              />
            </Field>
          )}
          {provider === "custom" && (
            <Field
              label="Script markup"
              hint="Runs with full page privileges on every deploy. Only <script> tags are allowed."
            >
              <textarea
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="<script defer src=…></script>"
                rows={3}
                className="w-full rounded-control border border-border bg-card px-3 py-2 font-mono text-[13px] placeholder:text-faint hover:border-rule-strong focus:border-brand/70 focus:outline-none focus:ring-3 focus:ring-brand/15"
              />
              {snippetError && <p className="mt-1 text-[12px] text-stop">{snippetError}</p>}
            </Field>
          )}
          <Field label="Google Search Console verification" hint="Optional site verification token.">
            <Input
              placeholder="Verification token"
              value={gsc}
              onChange={(e) => setGsc(e.target.value)}
            />
          </Field>
          {((provider !== "none" && !needsFields) || meta) && (
            <pre className="overflow-x-auto rounded-control border border-border bg-sunken p-3 font-mono text-[12px] text-muted-foreground">
              {[meta, snippet].filter(Boolean).join("\n")}
            </pre>
          )}
          <Err msg={error} />
        </div>
        <CardFooter doc={`${DOCS}/runway-json.md`} docLabel="Learn more about analytics">
          {saved && <span className="text-[12px] text-muted-foreground">Saved, applies to the next deploy.</span>}
          <Button size="sm" onClick={save} disabled={(provider !== "none" && needsFields) || !!snippetError}>
            Save
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
