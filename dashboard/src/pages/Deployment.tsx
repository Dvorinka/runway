import { api, deploymentLogsStream, type Deployment, type DeploymentManifest, type KeyDiff, type PromotionDiff } from "@/lib/api";
import { setCache, useCached } from "@/lib/cache";
import { useTowerData } from "@/lib/tower";
import { toast } from "@/components/Toast";
import {
  Button,
  CopyButton,
  EmptyState,
  EnvChip,
  Menu,
  Skeleton,
  StatusLabel,
  TimeAgo,
  isFailed,
  isRunning,
  type MenuItem,
} from "@/components/ui";
import { FlightPath, type Stage } from "@/components/viz/FlightPath";
import { livery } from "@/lib/livery";
import { LivePreview } from "@/components/LivePreview";
import { Ansi, stripAnsi } from "@/lib/ansi";
import { Lamp } from "@/components/brand";
import { cn, duration, elapsed, firstLine, fmtBytes, scrollIntoViewRespectingMotion } from "@/lib/utils";
import { ArrowUpRight, ChevronRight, Copy, Globe, Rocket, Search, X } from "@/components/icons";
import { ArrowDown, ArrowUpToLine, Download, FolderTree, GitBranch, GitCommitHorizontal, History, ListPlus, RefreshCw, Repeat } from "@/components/icons-extra";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

// Log lines arrive as "<rfc3339>\t<stream>\t<text>".
const logText = (l: string) => {
  const i = l.indexOf("\t");
  const j = i < 0 ? -1 : l.indexOf("\t", i + 1);
  return j < 0 ? l : l.slice(j + 1);
};

// `step`-stream lines are phase markers (prepare/deploy/finalize/live);
// they group the stream into collapsible sections instead of rendering as text.
const logStream = (l: string) => {
  const i = l.indexOf("\t");
  const j = i < 0 ? -1 : l.indexOf("\t", i + 1);
  return j < 0 ? "" : l.slice(i + 1, j);
};

const logTime = (l: string) => {
  const i = l.indexOf("\t");
  return i < 0 ? "" : l.slice(0, i);
};

interface LogSection {
  step: string | null;
  lines: string[];
}

function groupLogLines(lines: string[]): LogSection[] {
  const sections: LogSection[] = [{ step: null, lines: [] }];
  for (const l of lines) {
    if (logStream(l) === "step") sections.push({ step: logText(l), lines: [] });
    else sections[sections.length - 1].lines.push(l);
  }
  return sections.filter((s) => s.step !== null || s.lines.length > 0);
}

const STEP_TITLE: Record<string, string> = {
  prepare: "Build",
  deploy: "Deploy",
  finalize: "Finalize",
  live: "Live",
};
const stepTitle = (step: string) => STEP_TITLE[step] ?? step.charAt(0).toUpperCase() + step.slice(1);

function Sparkline({ values, max }: { values: number[]; max?: number }) {
  if (values.length < 2) return null;
  const peak = max ?? Math.max(...values, 1e-9);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - (Math.min(v, peak) / peak) * 26}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-2 h-6 w-full" aria-hidden>
      <polyline points={pts} fill="none" stroke="var(--rw-go)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Figures({ cells, live }: { cells: [string, string, number[]?, number?][]; live?: boolean }) {
  return (
    <dl className="grid grid-cols-2 overflow-hidden surface rounded-panel sm:grid-cols-4">
      {cells.map(([k, v, series, max], i) => (
        <div
          key={k}
          className={cn(
            "border-border px-4 py-3",
            i % 2 === 1 && "border-l",
            i >= 2 && "border-t sm:border-t-0",
            i > 0 && "sm:border-l",
          )}
        >
          <dt className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            {k}
            {live && i === 0 && <span className="lamp lamp-go beacon" style={{ width: 6, height: 6 }} aria-label="live" />}
          </dt>
          <dd className="designator mt-1 truncate text-[22px]">{v}</dd>
          {series && <Sparkline values={series} max={max} />}
        </div>
      ))}
    </dl>
  );
}

function LiveStats({ id }: { id: string }) {
  const [s, setS] = useState<Awaited<ReturnType<typeof api.deploymentStats>> | null>(null);
  const [hist, setHist] = useState<Awaited<ReturnType<typeof api.deploymentMetrics>>["samples"]>([]);
  useEffect(() => {
    const pull = () => api.deploymentStats(id).then(setS).catch(() => {});
    const pullHist = () => api.deploymentMetrics(id).then((m) => setHist(m.samples)).catch(() => {});
    pull();
    pullHist();
    const t = setInterval(pull, 5000);
    const th = setInterval(pullHist, 30000);
    return () => {
      clearInterval(t);
      clearInterval(th);
    };
  }, [id]);
  if (!s?.running) return null;
  const memPct = s.mem_limit ? Math.min(100, ((s.mem_used ?? 0) / s.mem_limit) * 100) : 0;
  return (
    <section aria-labelledby="live-h">
      <h2 id="live-h" className="mb-3 text-[15px] font-semibold">
        Container
      </h2>
      <Figures
        live
        cells={[
          ["CPU", `${s.cpu_pct?.toFixed(1)}%`, hist.map((m) => m.cpu_pct)],
          ["Memory", `${fmtBytes(s.mem_used ?? 0)} (${memPct.toFixed(0)}%)`, hist.map((m) => m.mem_used), s.mem_limit],
          ["Network in / out", `${fmtBytes(s.net_rx ?? 0)} / ${fmtBytes(s.net_tx ?? 0)}`],
          ["Processes", String(s.pids ?? 0), hist.map((m) => m.pids)],
        ]}
      />
    </section>
  );
}

function DeployStats({ id }: { id: string }) {
  const [samples, setSamples] = useState<Awaited<ReturnType<typeof api.deploymentMetrics>>["samples"]>([]);
  useEffect(() => {
    api.deploymentMetrics(id).then((m) => setSamples(m.samples)).catch(() => {});
  }, [id]);
  if (samples.length < 2) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const avgCpu = samples.reduce((a, s) => a + (s.cpu_pct ?? 0), 0) / samples.length;
  const peakMem = Math.max(...samples.map((s) => s.mem_used ?? 0));
  const rx = Math.max(0, (last.net_rx ?? 0) - (first.net_rx ?? 0));
  const tx = Math.max(0, (last.net_tx ?? 0) - (first.net_tx ?? 0));
  const spanH = (new Date(last.ts).getTime() - new Date(first.ts).getTime()) / 3600000;
  return (
    <section aria-labelledby="usage-h">
      <h2 id="usage-h" className="mb-3 text-[15px] font-semibold">
        While it ran
      </h2>
      <Figures
        cells={[
          ["Transfer in / out", `${fmtBytes(rx)} / ${fmtBytes(tx)}`],
          ["Average CPU", `${avgCpu.toFixed(1)}%`],
          ["Peak memory", fmtBytes(peakMem)],
          ["Sampled over", spanH < 1 ? `${Math.round(spanH * 60)}m` : `${spanH.toFixed(1)}h`],
        ]}
      />
    </section>
  );
}

function commitUrl(dep: Deployment) {
  if (!dep.repo_base_url || !dep.repo_provider || dep.repo_provider === "upload") return null;
  const dir = dep.repo_provider === "bitbucket" ? "commits" : "commit";
  return `${dep.repo_base_url}/${dir}/${dep.commit_sha}`;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 py-2">
      <dt className="text-[12.5px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-[13.5px]">{children}</dd>
    </div>
  );
}

/** Collapsible panel; content mounts on first open. */
function Disclosure({
  icon: Icon,
  title,
  hint,
  onOpen,
  children,
}: {
  icon: React.ElementType;
  title: string;
  hint: string;
  onOpen?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="overflow-hidden surface rounded-panel">
      <button
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent"
      >
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">{title}</span>
          <span className="block truncate text-[12.5px] text-muted-foreground">{hint}</span>
        </span>
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} />
      </button>
      {open && <div className="border-t border-border">{children}</div>}
    </section>
  );
}

// The standard tags a link preview consumes.
const OG_TAGS: [string, string, string][] = [
  ["og:title", "Title shown in link previews. Keep it under about 60 characters.", `<meta property="og:title" content="Page title">`],
  ["og:description", "Summary shown under the title.", `<meta property="og:description" content="Short summary">`],
  ["og:image", "Preview image URL, 5 MB at most: JPG, PNG, WEBP or GIF.", `<meta property="og:image" content="https://<host>/og.png">`],
  ["og:url", "Canonical URL of the page.", `<meta property="og:url" content="https://<host>/">`],
  ["og:type", "Object type, usually website.", `<meta property="og:type" content="website">`],
  ["twitter:card", "summary or summary_large_image.", `<meta name="twitter:card" content="summary_large_image">`],
  ["twitter:title", "Falls back to og:title.", `<meta name="twitter:title" content="Page title">`],
  ["twitter:description", "Falls back to og:description.", `<meta name="twitter:description" content="Short summary">`],
];

function ogValue(report: NonNullable<Awaited<ReturnType<typeof api.deploymentOg>>["report"]>, tag: string) {
  if (tag.startsWith("twitter:")) return report.twitter[tag.slice(8)] ?? null;
  if (tag.startsWith("og:")) return report.og[tag.slice(3)] ?? null;
  return null;
}

function OgPanel({ id }: { id: string }) {
  const [path, setPath] = useState("/");
  const [data, setData] = useState<Awaited<ReturnType<typeof api.deploymentOg>> | null>(null);
  const [busy, setBusy] = useState(false);

  function fetchOg(p: string) {
    setBusy(true);
    api
      .deploymentOg(id, p)
      .then(setData)
      .catch((e) => setData({ ok: false, url: "", reason: e.message }))
      .finally(() => setBusy(false));
  }

  const snippet = (s: string, value: string | null) =>
    value ? s.replace(/content="[^"]*"/, `content="${value.replace(/"/g, "&quot;")}"`) : s;
  const found = data?.ok && data.report ? OG_TAGS.filter(([t]) => ogValue(data.report!, t)).length : 0;
  const image = data?.ok && data.report ? ogValue(data.report, "og:image") : null;

  return (
    <Disclosure
      icon={Globe}
      title="Link preview"
      hint="How this deployment looks when someone shares it"
      onOpen={() => !data && !busy && fetchOg(path)}
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <label htmlFor="og-path" className="text-[12.5px] text-muted-foreground">
          Path
        </label>
        <input
          id="og-path"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && fetchOg(path)}
          placeholder="/"
          className="h-7 w-40 rounded-chip border border-border bg-transparent px-2 font-mono text-[12.5px] focus:border-brand focus:outline-none"
        />
        <Button size="sm" variant="ghost" onClick={() => fetchOg(path)} disabled={busy}>
          {busy ? "Checking…" : "Check"}
        </Button>
        {data?.ok && (
          <span className="ml-auto hidden text-[12.5px] text-muted-foreground sm:inline">
            {found} of {OG_TAGS.length} tags set
          </span>
        )}
      </div>
      {data && !data.ok && (
        <p className="px-4 py-3 text-[13px] text-muted-foreground">
          Could not fetch {data.url || "the deployment URL"}
          {data.reason ? `: ${data.reason}` : ""}.
        </p>
      )}
      {data?.ok && data.report && (
        <div className="grid gap-0 md:grid-cols-[280px_1fr]">
          <div className="border-b border-border p-4 md:border-b-0 md:border-r">
            <div className="overflow-hidden rounded-card border border-border bg-raised">
              <div className="flex aspect-[1.91/1] items-center justify-center bg-sunken text-[12px] text-faint">
                {image ? <img src={image} alt="" className="h-full w-full object-cover" /> : "No og:image"}
              </div>
              <div className="space-y-0.5 p-3">
                <p className="truncate font-mono text-[11.5px] text-muted-foreground">{data.url.replace(/^https?:\/\//, "")}</p>
                <p className="line-clamp-2 text-[13.5px] font-semibold">
                  {ogValue(data.report, "og:title") ?? data.report.title ?? "Untitled"}
                </p>
                <p className="line-clamp-2 text-[12.5px] text-muted-foreground">
                  {ogValue(data.report, "og:description") ?? data.report.description ?? ""}
                </p>
              </div>
            </div>
          </div>
          <ul className="divide-y divide-border">
            {OG_TAGS.map(([tag, hint, s]) => {
              const value = ogValue(data.report!, tag);
              return (
                <li key={tag} className="flex items-center gap-3 px-4 py-2">
                  <span className={cn("lamp shrink-0", value ? "lamp-go" : "lamp-off")} style={{ width: 7, height: 7 }} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[12.5px]">{tag}</span>
                    {value ? (
                      <span className="block truncate text-[12.5px] text-muted-foreground">{value}</span>
                    ) : (
                      <span className="block text-[12px] text-faint">{hint}</span>
                    )}
                  </span>
                  <CopyButton value={snippet(s, value)} label={value ? `Copy ${tag} tag` : `Copy suggested ${tag} tag`} className="h-7 w-7" />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!data && <Skeleton className="m-4 h-24" />}
    </Disclosure>
  );
}

const FILE_TYPES: [RegExp, string][] = [
  [/\.html?$/i, "HTML"],
  [/\.css$/i, "CSS"],
  [/\.m?js$/i, "JavaScript"],
  [/\.map$/i, "Source map"],
  [/\.(png|jpe?g|gif|svg|webp|ico|avif)$/i, "Image"],
  [/\.(woff2?|ttf|otf|eot)$/i, "Font"],
  [/\.(mp4|webm|mov|mp3|wav|ogg)$/i, "Media"],
  [/\.json$/i, "JSON"],
  [/\.(txt|md)$/i, "Text"],
  [/\.wasm$/i, "WASM"],
  [/\.pdf$/i, "PDF"],
];

const fileType = (path: string) => FILE_TYPES.find(([re]) => re.test(path))?.[1] ?? "File";

/** Deployed-file inventory with a size-by-type bar. Fetched on first open. */
function FilesPanel({ id }: { id: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.deploymentFiles>> | null>(null);
  const [filter, setFilter] = useState("");
  const all = data?.files ?? [];
  const files = all.filter((f) => !filter || f.path.toLowerCase().includes(filter.toLowerCase()));
  const total = all.reduce((n, f) => n + f.size, 0);
  const byType = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of all) m.set(fileType(f.path), (m.get(fileType(f.path)) ?? 0) + f.size);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [all]);
  const shades = ["var(--rw-ink)", "var(--rw-muted)", "var(--rw-faint)", "var(--rw-rule-strong)", "var(--rw-rule)"];

  return (
    <Disclosure
      icon={FolderTree}
      title="Files"
      hint="The static output this deployment serves"
      onOpen={() => !data && api.deploymentFiles(id).then(setData).catch(() => {})}
    >
      {!data && <Skeleton className="m-4 h-10" />}
      {data && !data.ok && (
        <p className="px-4 py-3 text-[13px] text-muted-foreground">
          {data.reason === "static_output_missing"
            ? "Static output was expected, but the published artifact is missing from storage."
            : "Server deployments keep their files inside the container image."}
        </p>
      )}
      {data?.ok && (
        <>
          <div className="space-y-2 border-b border-border px-4 py-3">
            <div className="flex h-2 overflow-hidden rounded-full bg-sunken" aria-hidden>
              {byType.map(([t, n], i) => (
                <span key={t} style={{ width: `${(n / Math.max(total, 1)) * 100}%`, background: shades[i] }} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
              {byType.map(([t, n], i) => (
                <span key={t} className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px]" style={{ background: shades[i] }} />
                  {t} <span className="font-mono">{fmtBytes(n)}</span>
                </span>
              ))}
              <span className="ml-auto font-mono">
                {all.length} files, {fmtBytes(total)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 border-b border-border px-4 py-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter paths"
              aria-label="Filter file paths"
              className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] placeholder:text-faint focus:outline-none"
            />
          </div>
          {files.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-muted-foreground">No files match.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-auto">
              {files.map((f) => (
                <li key={f.path} className="flex items-center gap-3 px-4 py-1.5 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
                  <span className="hidden w-24 shrink-0 text-muted-foreground sm:block">{fileType(f.path)}</span>
                  <span className="w-16 shrink-0 text-right font-mono text-muted-foreground">{fmtBytes(f.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Disclosure>
  );
}

function keyLine(diff: KeyDiff): string | null {
  const parts = [...diff.added.map((k) => `+${k}`), ...diff.removed.map((k) => `-${k}`), ...diff.changed.map((k) => `~${k}`)];
  return parts.length ? parts.join("  ") : null;
}

function PromotePreview({ diff }: { diff: PromotionDiff | null | undefined }) {
  if (diff === undefined) return <p className="mt-2 text-[12.5px] text-muted-foreground">Checking env and config…</p>;
  if (diff === null) {
    return (
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        Could not load the change list. Promoting still only moves the production alias.
      </p>
    );
  }
  const env = keyLine(diff.env);
  const config = keyLine(diff.config);
  const from = diff.from_deployment_id?.slice(0, 7);
  return (
    <dl className="mt-3 grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 font-mono text-[12px]">
      <dt className="font-sans text-muted-foreground">Alias</dt>
      <dd className="truncate">
        {diff.alias}
        <span className="font-sans text-muted-foreground">{from ? `, replaces ${from}` : ", first deployment on it"}</span>
      </dd>
      <dt className="font-sans text-muted-foreground">Env</dt>
      <dd>{env ?? <span className="font-sans text-muted-foreground">No changes</span>}</dd>
      <dt className="font-sans text-muted-foreground">Config</dt>
      <dd>{config ?? <span className="font-sans text-muted-foreground">No changes</span>}</dd>
      {diff.domains_unchanged.length > 0 && (
        <dd className="col-span-2 font-sans text-muted-foreground">
          Custom domains stay on the current deployment: {diff.domains_unchanged.join(", ")}
        </dd>
      )}
    </dl>
  );
}

export default function DeploymentPage() {
  const { id = "" } = useParams();
  return <DeploymentDetail key={id} id={id} />;
}

function DeploymentDetail({ id }: { id: string }) {
  const nav = useNavigate();
  const tower = useTowerData();
  const { data: cachedDep, error: depErr, refresh: refreshDep } = useCached(
    id ? `/api/v1/deployments/${id}` : null,
    () => api.deployment(id),
    { ttl: 8_000 },
  );
  const dep = !depErr && cachedDep?.id === id ? cachedDep : null;
  const setDep = (next: Deployment) => {
    setCache(`/api/v1/deployments/${id}`, next);
  };
  const [lines, setLines] = useState<string[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(true);
  const [following, setFollowing] = useState(true);
  const [logTab, setLogTab] = useState<"build" | "runtime">("build");
  const [stepOpen, setStepOpen] = useState<Record<number, boolean>>({});
  const logSectionRef = useRef<HTMLElement>(null);
  const errLineRef = useRef<HTMLDivElement>(null);
  const [aliasAction, setAliasAction] = useState<{
    kind: "rollback" | "promote";
    phase: "confirm" | "busy" | "done" | "error";
    error?: string;
  } | null>(null);
  // undefined = still loading, null = the preview request failed.
  const [promoteDiff, setPromoteDiff] = useState<PromotionDiff | null | undefined>(undefined);
  const promoteConfirm = aliasAction?.kind === "promote" && aliasAction.phase === "confirm";
  useEffect(() => {
    if (!promoteConfirm) {
      setPromoteDiff(undefined);
      return;
    }
    let gone = false;
    setPromoteDiff(undefined);
    api
      .promotionDiff(id)
      .then((diff) => !gone && setPromoteDiff(diff))
      .catch(() => !gone && setPromoteDiff(null));
    return () => {
      gone = true;
    };
  }, [promoteConfirm, id]);
  const [, setTick] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const [manifestState, setManifestState] = useState<{
    id: string;
    data: DeploymentManifest | null;
    error: string | null;
  }>({ id: "", data: null, error: null });
  const [manifestReload, setManifestReload] = useState(0);
  const [publicBusy, setPublicBusy] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  const manifest = manifestState.id === id ? manifestState.data : null;
  const manifestError = manifestState.id === id ? manifestState.error : null;

  useEffect(() => {
    if (!id) return;
    let gone = false;
    setManifestState({ id, data: null, error: null });
    api
      .deploymentManifest(id)
      .then((m) => {
        if (!gone) setManifestState({ id, data: m, error: null });
      })
      .catch((e) => {
        if (!gone)
          setManifestState({
            id,
            data: null,
            error: e instanceof Error ? e.message : "Manifest unavailable",
          });
      });
    return () => {
      gone = true;
    };
  }, [id, dep?.conclusion, manifestReload]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const dialogOpen = !!document.querySelector('[role="dialog"]');
      if (e.key === "/" && !typing && !dialogOpen) {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (e.key === "Escape" && document.activeElement === filterRef.current) {
        setFilter("");
        filterRef.current?.blur();
      } else if (e.key === "f" && !typing && !dialogOpen) {
        setFollowing((prev) => {
          const next = !prev;
          toast(next ? "Following live logs" : "Log follow paused", next ? "go" : "off");
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function togglePublicInspect() {
    if (!dep) return;
    setPublicBusy(true);
    const nextVal = !dep.public_inspect;
    try {
      const updated = await api.patchDeployment(dep.id, { public_inspect: nextVal });
      setDep(updated);
      toast(nextVal ? "Manifest is now public" : "Manifest restricted to project members", nextVal ? "go" : "off");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update manifest visibility", "stop");
    } finally {
      setPublicBusy(false);
    }
  }

  async function downloadSource() {
    if (!dep || sourceBusy) return;
    setSourceBusy(true);
    try {
      const res = await fetch(api.deploymentSourceUrl(dep.id), { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `source-${dep.id.slice(0, 8)}.tar.gz`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Source archive downloaded", "go");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Source archive unavailable", "stop");
    } finally {
      setSourceBusy(false);
    }
  }

  useEffect(() => {
    if (!id) return;
    let closed = false;

    // Logs come from two overlapping sources: the REST tail and the SSE
    // stream (which replays the tail before live lines, and again on every
    // reconnect). Dedupe against what's rendered; the rfc3339 prefix makes
    // each line unique, and using prev survives StrictMode remounts.
    const add = (batch: string[]) => {
      if (closed) return;
      setLines((prev) => {
        const existing = new Set(prev);
        const fresh = batch.filter((l) => !existing.has(l));
        return fresh.length ? [...prev, ...fresh].slice(-4000) : prev;
      });
    };
    api
      .deploymentLogs(id)
      .then((t) => add(t.split("\n").filter(Boolean)))
      .catch(() => {})
      .finally(() => {
        if (!closed) setLogsLoaded(true);
      });

    const es = deploymentLogsStream(id);
    es.onmessage = (ev) => add([ev.data as string]);
    return () => {
      closed = true;
      es.close();
    };
  }, [id]);

  // Re-fetch while running so status/conclusion settle live.
  const active = dep ? isRunning(dep.status, dep.conclusion) : false;
  const errMsg = typeof dep?.error === "string" ? dep.error : (dep?.error?.message ?? null);
  useEffect(() => {
    if (!active) return;
    const poll = setInterval(() => refreshDep(true), 3000);
    const tick = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [id, active, refreshDep]);

  useEffect(() => {
    if (following) logRef.current?.scrollTo(0, logRef.current.scrollHeight);
  }, [lines, following, logTab]);

  // Step-marker timestamps drive the flight path's per-stage timing.
  const marks = useMemo(() => {
    if (!logsLoaded) return null;
    const m: Record<string, string> = {};
    for (const l of lines) if (logStream(l) === "step") m[logText(l)] ??= logTime(l);
    return m;
  }, [lines, logsLoaded]);

  // Build vs runtime split: the worker marks the conclusion with a
  // `step live` line; later lines are post-deploy output. Older logs lack
  // the marker, so fall back to `runtime` lines after `finalize`.
  const { buildLines, runtimeLines } = useMemo(() => {
    const stepIndex = (name: string) =>
      lines.reduce((acc, l, i) => (logStream(l) === "step" && logText(l) === name ? i : acc), -1);
    const liveIdx = stepIndex("live");
    if (liveIdx >= 0) {
      return {
        buildLines: lines.slice(0, liveIdx),
        runtimeLines: lines.slice(liveIdx + 1).filter((l) => logStream(l) !== "step"),
      };
    }
    const finIdx = stepIndex("finalize");
    if (finIdx < 0) return { buildLines: lines, runtimeLines: [] };
    return {
      buildLines: lines.filter((l, i) => i <= finIdx || logStream(l) !== "runtime"),
      runtimeLines: lines.slice(finIdx + 1).filter((l) => logStream(l) === "runtime"),
    };
  }, [lines]);
  const sections = useMemo(() => groupLogLines(buildLines), [buildLines]);
  const viewLines = logTab === "runtime" ? runtimeLines : buildLines;

  const isErrorLine = (l: string) => {
    const stream = logStream(l);
    if (stream === "stderr") return true;
    const txt = logText(l);
    return /\b(error|err!|fatal|panic|failed)\b/i.test(txt);
  };
  const firstErrorLine = useMemo(() => viewLines.findIndex(isErrorLine), [viewLines]);

  if (dep === null) {
    return (
      <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
        {id && !depErr ? (
          <div className="space-y-4" role="status" aria-label="Loading deployment">
            <Skeleton className="h-9 w-48" />
            <Skeleton className="h-64 rounded-panel" />
          </div>
        ) : (
          <EmptyState icon={Rocket} title="Couldn't load deployment" hint={depErr?.message ?? "No deployment ID was supplied."}>
            {id && <Button variant="outline" onClick={() => refreshDep()}>Retry</Button>}
          </EmptyState>
        )}
      </div>
    );
  }

  function onLogScroll() {
    const el = logRef.current;
    if (!el) return;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
  }

  const lastSection = sections.length - 1;
  // Completed phases collapse; a click toggles and sticks.
  const sectionOpen = (i: number) => stepOpen[i] ?? i === lastSection;
  const depFailed = !!dep && isFailed(dep);

  function selectStage(stageKey: Stage["key"]) {
    if (stageKey === "live") {
      setLogTab("runtime");
    } else {
      setLogTab("build");
      const idx = sections.findIndex((s) => s.step === stageKey);
      if (idx >= 0) {
        setStepOpen((o) => ({ ...o, [idx]: true }));
      }
    }
    setFollowing(false);
    scrollIntoViewRespectingMotion(logSectionRef.current, { block: "start" });
  }

  function jumpToError() {
    setFollowing(false);
    if (logTab === "build") {
      const idx = sections.findIndex((s) => s.lines.some(isErrorLine));
      if (idx >= 0) setStepOpen((o) => ({ ...o, [idx]: true }));
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollIntoViewRespectingMotion(errLineRef.current, { block: "center" });
      });
    });
  }

  function downloadLogs() {
    const blob = new Blob([viewLines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `deploy-${id.slice(0, 8)}${logTab === "runtime" ? "-runtime" : ""}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const envLabel = (d: Deployment) => (d.environment_id === "prod" ? "Production" : `The ${d.environment_id} environment`);

  const isCurrent = !!dep && dep.env_state?.current_deployment_id === dep.id;
  const canRollback = !!dep && dep.env_state?.previous_deployment_id === dep.id;
  const isProduction = !!dep && dep.prod_state?.current_deployment_id === dep.id;
  const canPromote = !!dep && dep.conclusion === "succeeded" && !isProduction;
  const canSkip = !!dep && !dep.conclusion && ["pending", "queued"].includes(dep.status);

  function doAliasAction(kind: "rollback" | "promote") {
    if (!dep) return;
    setAliasAction({ kind, phase: "busy" });
    const call =
      kind === "rollback"
        ? api.rollback(dep.project_id, dep.environment_id).then(() => {})
        : api.promote(dep.id).then(() => {});
    call
      .then(() => {
        setAliasAction({ kind, phase: "done" });
        toast(kind === "rollback" ? "Rolled back" : "Promoted to production", "go");
        tower.refresh();
        refreshDep(true);
      })
      .catch((e) => setAliasAction({ kind, phase: "error", error: e.message ?? "unknown error" }));
  }

  function menuItems(d: Deployment): MenuItem[] {
    const copy = (t: string) => navigator.clipboard.writeText(t).catch(() => {});
    const items: MenuItem[] = [];
    if (canRollback)
      items.push({
        label: "Instant rollback",
        icon: <History className="h-3.5 w-3.5" />,
        onSelect: () => setAliasAction({ kind: "rollback", phase: "confirm" }),
      });
    if (canPromote)
      items.push({
        label: "Promote to production",
        icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
        onSelect: () => setAliasAction({ kind: "promote", phase: "confirm" }),
      });
    items.push(
      { label: "Copy site URL", icon: <Copy className="h-3.5 w-3.5" />, disabled: !d.preview_url, onSelect: () => d.preview_url && copy(d.preview_url) },
      { label: "Copy deployment ID", icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => copy(d.id) },
      {
        label: "Redeploy",
        icon: <Repeat className="h-3.5 w-3.5" />,
        onSelect: () =>
          api
            .redeploy(d.id)
            .then((n) => {
              toast("Redeployment started", "intent");
              tower.refresh();
              nav(`/deployments/${n.id}`);
            })
            .catch((e) => toast(e instanceof Error ? e.message : "Redeploy failed", "stop")),
      },
      {
        label: "Refresh status",
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        onSelect: () => api.reconcile(d.id).then(setDep).catch(() => refreshDep(true)),
      },
    );
    if (canSkip)
      items.push({
        label: "Skip build",
        icon: <ListPlus className="h-3.5 w-3.5" />,
        onSelect: () =>
          api.skip(d.id).then(() => {
            toast("Build skipped", "go");
            refreshDep(true);
          }),
      });
    return items;
  }

  // urls.* are bare hostnames; inherit the scheme dep.url carries.
  const scheme = dep?.url?.split("://")[0] || "https";
  const toHref = (u: string) => (u.startsWith("http") ? u : `${scheme}://${u}`);
  const urls: { label: string; host: string }[] = [];
  for (const [label, host] of [
    [dep?.environment_id === "prod" ? "Production" : "Environment", dep?.urls?.environment],
    ["Branch", dep?.urls?.branch],
    ["This deployment", dep?.urls?.immutable],
  ] as const) {
    if (host && !urls.some((u) => u.host === host)) urls.push({ label, host });
  }
  const live = dep?.conclusion === "succeeded";
  const mainUrl = dep?.preview_url ?? null;
  const title = firstLine(dep?.commit_meta?.message) || (dep ? `Deployment ${dep.commit_sha.slice(0, 7)}` : "");
  const took = dep && !active ? duration(dep.created_at, dep.concluded_at) : null;
  const cUrl = dep ? commitUrl(dep) : null;
  const tone = aliasAction?.phase === "error" ? "stop" : aliasAction?.phase === "done" ? "go" : "hold";

  return (
    <div className="page-enter mx-auto max-w-[1100px] space-y-6 px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
          {dep ? (
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <StatusLabel d={dep} />
              <EnvChip env={dep.environment_id} />
              {(isProduction || isCurrent) && (
                <span className="rounded-chip border border-go/40 px-1.5 py-0.5 text-[11.5px] font-medium text-go">
                  {isProduction ? "Serving production" : "Current in environment"}
                </span>
              )}
              <Link to={`/projects/${dep.project_id}`} className="text-[13px] text-muted-foreground hover:text-foreground">
                {dep.project_name}
              </Link>
            </div>
          ) : (
            <Skeleton className="mb-3 h-5 w-48" />
          )}
          <h1 className="title-condensed text-[26px] leading-tight sm:text-[30px]" data-testid="deployment-title">
            {title || <Skeleton className="h-8 w-80" />}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {mainUrl && dep && (
            <a
              href={`/api/v1/projects/${dep.project_id}/site-toolbar/launch?url=${encodeURIComponent(mainUrl)}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="outline">
                Visit <ArrowUpRight />
              </Button>
            </a>
          )}
          {active && (
            <Button
              variant="outline"
              onClick={() =>
                api
                  .cancel(id)
                  .then((next) => {
                    setDep(next);
                    tower.refresh();
                    toast("Deployment canceled", "off");
                  })
                  .catch((e) => toast(e instanceof Error ? e.message : "Cancel failed", "stop"))
              }
              data-testid="cancel-deployment"
            >
              <X /> Cancel
            </Button>
          )}
          {dep && <Menu title="Deployment actions" items={menuItems(dep)} />}
        </div>
      </header>

      {aliasAction && dep && (
        <div
          role="status"
          className={cn(
            "rounded-card border px-4 py-3",
            tone === "stop" && "border-stop/40 bg-stop/10",
            tone === "go" && "border-go/40 bg-go/10",
            tone === "hold" && "border-hold/40 bg-hold/10",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13.5px]">
              {aliasAction.phase === "confirm" &&
                aliasAction.kind === "rollback" &&
                `${envLabel(dep)} will serve ${dep.commit_sha.slice(0, 7)} again, replacing the current deployment.`}
              {aliasAction.phase === "confirm" &&
                aliasAction.kind === "promote" &&
                `Production will serve ${dep.commit_sha.slice(0, 7)}, replacing the current deployment.`}
              {aliasAction.phase === "busy" && (aliasAction.kind === "rollback" ? `Rolling back ${envLabel(dep).toLowerCase()}…` : "Promoting to production…")}
              {aliasAction.phase === "done" &&
                (aliasAction.kind === "rollback" ? `${envLabel(dep)} now serves this deployment.` : "Production now serves this deployment.")}
              {aliasAction.phase === "error" && `${aliasAction.kind === "rollback" ? "Rollback" : "Promote"} failed: ${aliasAction.error}`}
            </p>
            <span className="flex gap-2">
              {aliasAction.phase === "confirm" && (
                <Button size="sm" onClick={() => doAliasAction(aliasAction.kind)} data-testid="confirm-alias-action">
                  {aliasAction.kind === "rollback" ? "Roll back" : "Promote"}
                </Button>
              )}
              {aliasAction.phase !== "busy" && (
                <Button size="sm" variant="ghost" onClick={() => setAliasAction(null)}>
                  {aliasAction.phase === "confirm" ? "Cancel" : "Dismiss"}
                </Button>
              )}
            </span>
          </div>
          {promoteConfirm && <PromotePreview diff={promoteDiff} />}
        </div>
      )}

      {/* The flight strip: lifecycle route, then the facts and the live site. */}
      <section className="surface overflow-hidden rounded-panel" aria-label="Deployment summary">
        <div className="asphalt relative overflow-hidden px-5 pb-4 pt-6 sm:px-8">
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgb(255_255_255/0.06)_1px,transparent_1.2px)] [background-size:14px_14px]" />
          {dep && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{ background: `radial-gradient(70% 90% at 100% 0%, color-mix(in oklab, ${livery(dep.project_id).from} 30%, transparent), transparent 70%)` }}
            />
          )}
          {dep ? <FlightPath dep={dep} marks={marks} onStageSelect={selectStage} className="relative" /> : <Skeleton className="h-40 bg-white/5" />}
        </div>
        {errMsg && (
          <div className="flex gap-3 border-b border-stop/30 bg-stop/10 px-5 py-3 sm:px-8">
            <span className="lamp lamp-stop mt-1.5 shrink-0" style={{ width: 7, height: 7 }} />
            <p className="min-w-0 whitespace-pre-wrap break-words font-mono text-[12.5px] text-stop">{errMsg}</p>
          </div>
        )}
        {dep && (
          <div className={cn("grid grid-cols-1 gap-6 p-5 sm:px-8", mainUrl && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]")}>
            <dl className="min-w-0 divide-y divide-border">
              <Fact label="Source">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12.5px]">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
                    {dep.branch}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                    {cUrl ? (
                      <a href={cUrl} target="_blank" rel="noreferrer" className="hover:underline">
                        {dep.commit_sha.slice(0, 7)}
                      </a>
                    ) : (
                      dep.commit_sha.slice(0, 7)
                    )}
                  </span>
                </span>
                {dep.repo_provider && dep.repo_provider !== "upload" && dep.repo_full_name && (
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{dep.repo_full_name}</span>
                )}
              </Fact>
              <Fact label="Created">
                <TimeAgo at={dep.created_at} />
                {dep.commit_meta?.author && <span className="text-muted-foreground"> by {dep.commit_meta.author}</span>}
                {dep.trigger && <span className="text-muted-foreground"> via {dep.trigger}</span>}
              </Fact>
              <Fact label={active ? "Running for" : "Duration"}>
                <span className="font-mono text-[12.5px]">{active ? elapsed(dep.created_at) : (took ?? "–")}</span>
              </Fact>
              <Fact label="CLI">
                <span className="flex min-w-0 items-center gap-1">
                  <code className="min-w-0 truncate text-[12px]" title={`runway inspect ${dep.id}`}>runway inspect {dep.id}</code>
                  <CopyButton value={`runway inspect ${dep.id}`} label="Copy CLI inspection command" className="h-6 w-6 shrink-0" />
                </span>
              </Fact>
              <Fact label="Domains">
                {!dep.conclusion ? (
                  <span className="text-muted-foreground">Available after the deployment is ready</span>
                ) : !live ? (
                  <span className="text-muted-foreground">This deployment never went live.</span>
                ) : urls.length === 0 ? (
                  <span className="text-muted-foreground">No domains are available</span>
                ) : (
                  <ul className="space-y-0.5">
                    {urls.map((u) => (
                      <li key={u.host} className="flex min-w-0 items-center gap-1">
                        <a
                          href={toHref(u.host)}
                          target="_blank"
                          rel="noreferrer"
                          title={u.label}
                          className="truncate font-mono text-[12.5px] hover:underline"
                        >
                          {u.host}
                        </a>
                        <CopyButton value={toHref(u.host)} label={`Copy ${u.label.toLowerCase()} URL`} className="h-6 w-6 shrink-0" />
                      </li>
                    ))}
                  </ul>
                )}
              </Fact>
            </dl>
            {mainUrl && (
              <LivePreview
                url={mainUrl}
                deploymentId={dep.id}
                projectId={dep.project_id}
                launchToolbar
              />
            )}
          </div>
        )}
      </section>

      {/* Flight manifest & source pull (Bet 4 / Bet 5) */}
      {dep && (
        <section className="surface rounded-panel p-5 sm:px-8" aria-label="Flight manifest" data-testid="flight-manifest">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14px] font-semibold">Flight manifest</h2>
                <span className="font-mono text-[11.5px] text-faint">{manifest?.id.slice(0, 8) ?? dep.id.slice(0, 8)}</span>
              </div>
              <p className="mt-0.5 max-w-2xl text-[12.5px] text-muted-foreground">
                Runtime metadata, usage totals, and env key names. Secret values are never exposed.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <button
                type="button"
                disabled={publicBusy}
                aria-pressed={!!dep.public_inspect}
                aria-busy={publicBusy}
                aria-keyshortcuts="p"
                onClick={togglePublicInspect}
                data-testid="toggle-public-inspect"
                title="Public inspect lets anyone with the manifest URL read metadata and env key names, never values."
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-control border px-3 text-[12.5px] font-medium transition-colors disabled:opacity-60",
                  dep.public_inspect
                    ? "border-go/40 bg-go/10 text-foreground hover:bg-go/15"
                    : "border-border bg-card hover:bg-raised",
                )}
              >
                <Lamp tone={dep.public_inspect ? "go" : "off"} size={7} />
                {publicBusy ? "Updating..." : dep.public_inspect ? "Public inspect on" : "Public inspect off"}
              </button>
              {dep.repo_provider === "upload" && (
                <Button variant="outline" size="sm" onClick={downloadSource} disabled={sourceBusy}>
                  <Download /> {sourceBusy ? "Preparing..." : "Download source"}
                </Button>
              )}
            </div>
          </div>
          {manifest ? (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-control border border-border bg-raised/40 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">Preset</div>
                  <div className="mt-0.5 truncate font-mono text-[12.5px]">{manifest.preset ?? "custom"}</div>
                </div>
                <div className="rounded-control border border-border bg-raised/40 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">Runtime</div>
                  <div className="mt-0.5 font-mono text-[12.5px]">{manifest.runtime}</div>
                </div>
                <div className="rounded-control border border-border bg-raised/40 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">Build time</div>
                  <div className="mt-0.5 font-mono text-[12.5px] tabular">{manifest.usage.build_seconds}s</div>
                </div>
                <div className="rounded-control border border-border bg-raised/40 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">Artifact</div>
                  <div className="mt-0.5 font-mono text-[12.5px] tabular">{fmtBytes(manifest.usage.artifact_bytes)}</div>
                </div>
                <div className="rounded-control border border-border bg-raised/40 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">Log size</div>
                  <div className="mt-0.5 font-mono text-[12.5px] tabular">{fmtBytes(manifest.usage.log_bytes)}</div>
                </div>
              </div>
              {manifest.env_keys.length > 0 && (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[12px] text-muted-foreground">Env keys:</span>
                  {manifest.env_keys.map((k) => (
                    <code
                      key={k}
                      className="max-w-full break-all rounded-chip border border-border bg-raised px-2 py-0.5 font-mono text-[11.5px]"
                    >
                      {k}
                    </code>
                  ))}
                </div>
              )}
              {dep.public_inspect && (
                <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-control border border-go/30 bg-go/10 px-3 py-2">
                  <Lamp tone="go" size={7} />
                  <span className="text-[12px] text-foreground">Public manifest URL</span>
                  <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground">
                    {`${window.location.origin}/api/v1/deployments/${dep.id}/manifest`}
                  </code>
                  <CopyButton
                    value={`${window.location.origin}/api/v1/deployments/${dep.id}/manifest`}
                    label="Copy public manifest URL"
                    className="h-6 w-6 shrink-0"
                  />
                </div>
              )}
            </div>
          ) : manifestError ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-hold/30 bg-hold/10 px-3 py-2">
              <span className="text-[12.5px] text-foreground">Manifest unavailable: {manifestError}</span>
              <Button variant="ghost" size="sm" onClick={() => setManifestReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          ) : (
            <div className="mt-4 space-y-2" aria-busy="true">
              <Skeleton className="h-14" />
              <div className="text-[12.5px] text-muted-foreground">Loading manifest...</div>
            </div>
          )}
        </section>
      )}

      {/* Logs are always read at night. */}
      <section ref={logSectionRef} className="terminal relative flex h-[56vh] min-h-72 flex-col overflow-hidden rounded-panel" aria-label="Logs">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--t-rule)] px-3 py-2">
          <div className="flex items-center gap-3">
            <div role="tablist" className="flex rounded-[7px] bg-white/[0.06] p-0.5">
              {(["build", "runtime"] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={logTab === t}
                  onClick={() => setLogTab(t)}
                  className={cn(
                    "rounded-[5px] px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                    logTab === t ? "bg-white/[0.12] text-white" : "text-[var(--t-muted)] hover:text-white",
                  )}
                >
                  {t === "build" ? "Build" : "Runtime"}
                  <span className="ml-1.5 font-mono text-[11px] opacity-60">{(t === "build" ? buildLines : runtimeLines).length}</span>
                </button>
              ))}
            </div>
            {active && (
              <span className="flex items-center gap-1.5 text-[12px] text-[var(--t-muted)]">
                <span className="lamp lamp-go beacon" style={{ width: 6, height: 6 }} />
                Streaming
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {depFailed && firstErrorLine >= 0 && (
              <button
                type="button"
                onClick={jumpToError}
                className="mr-1 inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-stop/15 px-2 text-[11.5px] font-medium text-stop transition-colors hover:bg-stop/25"
              >
                Jump to error
              </button>
            )}
            <button
              type="button"
              onClick={() => setWrap((w) => !w)}
              aria-pressed={wrap}
              className={cn(
                "inline-flex h-7 items-center rounded-[6px] px-2 text-[11.5px] transition-colors",
                wrap ? "bg-white/[0.1] text-white" : "text-[var(--t-muted)] hover:bg-white/10 hover:text-white",
              )}
            >
              Wrap
            </button>
            <label className="flex h-7 items-center gap-1.5 rounded-[6px] bg-white/[0.06] px-2 transition-shadow focus-within:ring-2 focus-within:ring-white/40">
              <Search className="h-3.5 w-3.5 text-[var(--t-muted)]" />
              <input
                ref={filterRef}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter (/)"
                aria-label="Filter log lines"
                aria-keyshortcuts="/"
                className="w-20 bg-transparent text-[12.5px] text-white placeholder:text-[var(--t-muted)] focus:outline-none sm:w-36"
              />
            </label>
            <CopyButton value={viewLines.map(logText).join("\n")} label="Copy logs" className="h-7 w-7 text-[var(--t-muted)] hover:bg-white/10 hover:text-white" />
            <button
              onClick={downloadLogs}
              title="Download logs"
              aria-label="Download logs"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--t-muted)] transition-colors hover:bg-white/10 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div ref={logRef} onScroll={onLogScroll} className="flex-1 overflow-auto px-4 py-3 font-mono text-[12.5px] leading-[1.65]">
          {viewLines.length === 0 ? (
            <span className="text-[var(--t-muted)]">
              {lines.length === 0
                ? logsLoaded
                  ? "Waiting for the worker to pick this up…"
                  : "Loading logs…"
                : logTab === "runtime"
                  ? "No runtime output yet. Container output and lifecycle events appear here after go-live."
                  : "No build output."}
            </span>
          ) : filter ? (
            viewLines.map((l, i) =>
              logStream(l) === "step" ||
              !stripAnsi(logText(l))
                .toLowerCase()
                .includes(filter.toLowerCase()) ? null : (
                <div key={i} className={cn("flex gap-3", wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre")}>
                  <span className="w-8 shrink-0 select-none text-right text-[11px] text-[#7f8a99]">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <Ansi text={logText(l)} />
                  </span>
                </div>
              ),
            )
          ) : logTab === "runtime" ? (
            runtimeLines.map((l, i) => {
              const err = isErrorLine(l);
              return (
                <div
                  key={i}
                  ref={err && i === firstErrorLine ? errLineRef : undefined}
                  className={cn(
                    "flex gap-3",
                    wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre",
                    err && "border-l-2 border-stop/70 bg-stop/[0.06] pl-2",
                  )}
                >
                  <span className="w-8 shrink-0 select-none text-right text-[11px] text-[#7f8a99]">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <Ansi text={logText(l)} />
                  </span>
                </div>
              );
            })
          ) : (
            (() => {
              let lineNo = 0;
              let setFirstErr = false;
              return sections.map((s, si) => (
                <div key={si}>
                  {s.step !== null && (
                    <button
                      onClick={() => setStepOpen((o) => ({ ...o, [si]: !sectionOpen(si) }))}
                      aria-expanded={sectionOpen(si)}
                      className="-mx-2 mt-1 flex w-[calc(100%+1rem)] items-center gap-2 rounded-[6px] px-2 py-1.5 text-left font-sans transition-colors hover:bg-white/[0.05]"
                    >
                      <ChevronRight className={cn("h-3.5 w-3.5 text-[var(--t-muted)] transition-transform", sectionOpen(si) && "rotate-90")} />
                      <span className="text-[12.5px] font-semibold text-white">{stepTitle(s.step)}</span>
                      <span className="text-[11.5px] text-[var(--t-muted)]">
                        {s.lines.length} line{s.lines.length === 1 ? "" : "s"}
                      </span>
                    </button>
                  )}
                  {s.lines.map((l, i) => {
                    lineNo++;
                    if (s.step !== null && !sectionOpen(si)) return null;
                    const err = isErrorLine(l);
                    const attachErrRef = err && !setFirstErr;
                    if (attachErrRef) setFirstErr = true;
                    return (
                      <div
                        key={i}
                        ref={attachErrRef ? errLineRef : undefined}
                        className={cn(
                          "flex gap-3",
                          wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre",
                          s.step !== null && "pl-5",
                          err && "border-l-2 border-stop/70 bg-stop/[0.06] pl-2",
                        )}
                      >
                        <span className="w-8 shrink-0 select-none text-right text-[11px] text-[#7f8a99]">{lineNo}</span>
                        <span className="min-w-0 flex-1">
                          <Ansi text={logText(l)} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              ));
            })()
          )}
        </div>
        {!following && (
          <button
            onClick={() => setFollowing(true)}
            aria-keyshortcuts="f"
            aria-label="Follow latest log lines"
            className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-[7px] bg-white/[0.12] px-2.5 py-1.5 text-[12px] font-medium text-white backdrop-blur transition-colors hover:bg-white/[0.18]"
          >
            <ArrowDown className="h-3.5 w-3.5" /> Latest
          </button>
        )}
      </section>

      {dep?.conclusion === "succeeded" && dep.container_status === "running" && <LiveStats id={id} />}
      {dep && <DeployStats id={id} />}
      {dep?.conclusion === "succeeded" && (
        <div className="space-y-3">
          <OgPanel id={id} />
          <FilesPanel id={id} />
        </div>
      )}
    </div>
  );
}
