import { api, type DeploymentPreview } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Lamp } from "@/components/brand";
import { ArrowUpRight, Monitor } from "@/components/icons";
import { RefreshCw, Smartphone } from "@/components/icons-extra";
import { Button, CopyButton, Skeleton } from "@/components/ui";
import { useEffect, useRef, useState } from "react";

const viewports = {
  desktop: { icon: Monitor, label: "Desktop", width: 1280, height: 800 },
  mobile: { icon: Smartphone, label: "Phone", width: 390, height: 700 },
} as const;

function safeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export function LivePreview({
  url,
  deploymentId,
  preferPrimary = false,
  projectId,
  launchToolbar = false,
}: {
  url: string;
  deploymentId?: string;
  preferPrimary?: boolean;
  projectId?: string;
  launchToolbar?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState<keyof typeof viewports>("desktop");
  const [reload, setReload] = useState(0);
  const [probe, setProbe] = useState<DeploymentPreview | null | undefined>(
    deploymentId ? undefined : null,
  );
  const [ogImgFailed, setOgImgFailed] = useState(false);
  const { width, height } = viewports[mode];
  const scale = Math.min(size.width / width, size.height / height, 1);

  let site: URL | null = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") site = parsed;
  } catch {
    // Keep an invalid address out of the preview and link.
  }
  const baseReason = !site
    ? "The deployment URL is invalid."
    : site.hostname === window.location.hostname
      ? "The deployment and dashboard share an address. Open the site directly."
      : window.location.protocol === "https:" && site.protocol === "http:"
        ? "This site uses HTTP. Open it directly, or configure HTTPS for deployment links."
        : null;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setSize({ width: e.contentRect.width, height: e.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!deploymentId || baseReason) {
      setProbe(null);
      return;
    }
    let alive = true;
    setProbe(undefined);
    setOgImgFailed(false);
    api
      .deploymentPreview(deploymentId, preferPrimary)
      .then((res) => {
        if (alive) setProbe(res);
      })
      .catch(() => {
        if (alive) setProbe(null);
      });
    return () => {
      alive = false;
    };
  }, [deploymentId, preferPrimary, url, reload, baseReason]);

  const effectiveIframeUrl = probe?.embeddable
    ? safeHttpUrl(probe.iframe_url) ?? site?.href ?? null
    : probe === null
      ? site?.href ?? null
      : null;
  const openHref =
    site && projectId && launchToolbar
      ? `/api/v1/projects/${projectId}/site-toolbar/launch?url=${encodeURIComponent(site.href)}`
      : site?.href ?? null;
  const og = probe?.og ?? null;
  const ogImage = safeHttpUrl(og?.og?.image);
  const ogTitle = og?.og?.title || og?.title || null;
  const ogDesc = og?.og?.description || og?.description || null;
  const statusCode = probe?.status ?? null;
  const lampTone =
    statusCode !== null && statusCode >= 500
      ? "stop"
      : statusCode !== null && statusCode >= 400
        ? "hold"
        : probe?.content_type && !probe.content_type.toLowerCase().includes("html")
          ? "off"
          : "hold";

  return (
    <section aria-label="Site preview" className="min-w-0 self-start overflow-hidden rounded-card border border-border bg-raised">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="text-[13px] font-semibold">Site preview</h3>
          {probe?.embeddable && probe.via_fallback && (
            <span
              title="Embedding via the Runway preview route because the public domain restricts iframes."
              className="rounded-chip border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
            >
              Preview alias
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {!baseReason && (
            <>
              {(["desktop", "mobile"] as const).map((value) => {
                const { icon: Icon, label } = viewports[value];
                return (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${label} preview`}
                    aria-pressed={mode === value}
                    title={label}
                    onClick={() => setMode(value)}
                    className={cn("h-8 w-8 px-0", mode === value && "bg-raised text-intent-ink")}
                  >
                    <Icon />
                  </Button>
                );
              })}
              <Button type="button" variant="ghost" size="sm" aria-label="Reload preview" title="Reload preview" onClick={() => setReload((n) => n + 1)} className="h-8 w-8 px-0">
                <RefreshCw />
              </Button>
            </>
          )}
          {site && <CopyButton value={site.href} label="Copy site URL" className="h-8 w-8" />}
        </div>
      </div>
      <div
        ref={box}
        className={cn(
          "asphalt relative flex w-full items-center justify-center overflow-hidden",
          mode === "mobile" && !baseReason ? "h-[clamp(260px,50vh,420px)]" : "aspect-[16/10]",
        )}
      >
        {baseReason ? (
          <p className="max-w-[30ch] px-4 text-center text-[13px] text-muted-foreground">{baseReason}</p>
        ) : probe === undefined ? (
          <Skeleton className="h-full w-full rounded-none bg-white/[0.04]" />
        ) : probe && !probe.embeddable ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 text-center">
            {ogTitle || ogDesc || (ogImage && !ogImgFailed) ? (
              <div className="flex w-full max-w-[360px] flex-col overflow-hidden rounded-card border border-white/10 bg-[#12171f] text-left">
                {ogImage && !ogImgFailed && (
                  <img
                    src={ogImage}
                    alt=""
                    onError={() => setOgImgFailed(true)}
                    className="h-28 w-full object-cover"
                  />
                )}
                <div className="space-y-1 p-3.5">
                  {ogTitle && <p className="line-clamp-1 text-[13.5px] font-semibold text-[#e8ecf1]">{ogTitle}</p>}
                  {ogDesc && <p className="line-clamp-2 text-[12px] text-[#8d98a9]">{ogDesc}</p>}
                  <p className="pt-1 flex items-center gap-2 text-[11px] text-[#8d98a9]">
                    <Lamp tone={lampTone} size={6} />
                    <span>{probe.reason || "Live embed unavailable"}</span>
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex max-w-[320px] flex-col items-center gap-2.5">
                <div className="flex items-center gap-2 font-mono text-[12px] text-[#e8ecf1]">
                  <Lamp tone={lampTone} size={7} />
                  {statusCode ? `HTTP ${statusCode}` : "Preview unavailable"}
                  {probe.content_type && (
                    <span className="truncate text-[#8d98a9]">{probe.content_type.split(";")[0]}</span>
                  )}
                </div>
                <p className="text-[12.5px] text-[#8d98a9]">
                  {probe.reason || "This deployment cannot be embedded right now."}
                </p>
                {openHref && (
                  <a href={openHref} target="_blank" rel="noreferrer">
                    <Button variant="outline" size="sm" className="border-white/15 bg-white/5 text-[#e8ecf1] hover:bg-white/10">
                      Open site <ArrowUpRight />
                    </Button>
                  </a>
                )}
              </div>
            )}
          </div>
        ) : scale > 0 && effectiveIframeUrl && (
          <div className="relative overflow-hidden" style={{ width: width * scale, height: height * scale }}>
            <iframe
              key={`${effectiveIframeUrl}:${reload}`}
              src={effectiveIframeUrl}
              title="Live site preview"
              loading="lazy"
              tabIndex={-1}
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="no-referrer"
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white"
              style={{ width, height, transform: `scale(${scale})` }}
            />
          </div>
        )}
      </div>
      {site && openHref && (
        <a
          href={openHref}
          target="_blank"
          rel="noreferrer"
          title="Open the full site in a new tab"
          className="flex min-w-0 items-center justify-between gap-2 border-t border-border bg-card px-3 py-2.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <span className="truncate font-mono">{site.host}</span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium">
            Open site <ArrowUpRight className="h-3.5 w-3.5" />
          </span>
        </a>
      )}
    </section>
  );
}
