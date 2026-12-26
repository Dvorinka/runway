import { api, type DeploymentPreview } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Lamp } from "@/components/brand";
import { ArrowUpRight, Monitor } from "@/components/icons";
import { RefreshCw, Smartphone } from "@/components/icons-extra";
import { Button, Skeleton } from "@/components/ui";
import { useEffect, useRef, useState } from "react";
import { decideFrame, decideSiteFrame, parseHttpUrl, scriptsRequired } from "@/lib/preview";

const viewports = {
  desktop: { icon: Monitor, label: "Desktop", width: 1280, height: 800 },
  mobile: { icon: Smartphone, label: "Phone", width: 390, height: 700 },
} as const;

export function LivePreview({
  url,
  deploymentId,
  preferPrimary = false,
  projectId,
  launchToolbar = false,
  scripts,
  preset,
}: {
  url: string;
  deploymentId?: string;
  preferPrimary?: boolean;
  projectId?: string;
  launchToolbar?: boolean;
  /** Known script-dependent sites use the explicit Open site fallback. */
  scripts?: boolean;
  /** Optional preset hint; the preview probe also carries the deployment preset. */
  preset?: string | null;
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

  const site = parseHttpUrl(url);
  const urlDecision = decideFrame(url, { scripts: false });
  const baseReason = !urlDecision.ok ? urlDecision.reason : null;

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

  const needsScripts = scriptsRequired({ scripts, preset, probePreset: probe?.preset });
  const candidateDecision =
    probe?.embeddable
      ? decideSiteFrame(probe.iframe_url, site?.href, { scripts: needsScripts })
      : probe === null
        ? decideFrame(site?.href, { scripts: needsScripts })
        : null;
  const blockedDecision = candidateDecision && !candidateDecision.ok ? candidateDecision : null;
  const openHref =
    site && projectId && launchToolbar
      ? `/api/v1/projects/${projectId}/site-toolbar/launch?url=${encodeURIComponent(site.href)}`
      : blockedDecision?.openUrl ?? site?.href ?? null;
  const og = probe?.og ?? null;
  const ogImage = parseHttpUrl(og?.og?.image)?.href ?? null;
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
    <section aria-label="Site preview" className="min-w-0">
      <div className="flex h-11 items-center justify-between gap-2 border-b border-border pl-4 pr-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {site && openHref ? (
            <a
              href={openHref}
              target="_blank"
              rel="noreferrer"
              title="Open the full site in a new tab"
              className="inline-flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="truncate">{site.host}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
            </a>
          ) : (
            <h3 className="text-[13px] font-medium">Site preview</h3>
          )}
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
                    className={cn("h-8 w-8 px-0", mode === value && "text-foreground")}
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
        </div>
      </div>
      <div
        ref={box}
        className={cn(
          "frame relative flex w-full items-center justify-center overflow-hidden",
          mode === "mobile" && !baseReason ? "h-[clamp(260px,50vh,420px)]" : "aspect-[16/10]",
        )}
      >
        {baseReason ? (
          <div className="flex max-w-[320px] flex-col items-center gap-2.5 px-4 text-center">
            <p className="text-[13px] text-muted-foreground">{baseReason}</p>
            {openHref && (
              <a href={openHref} target="_blank" rel="noreferrer">
                <Button variant="outline" size="sm">
                  Open site <ArrowUpRight />
                </Button>
              </a>
            )}
          </div>
        ) : probe === undefined ? (
          <Skeleton className="h-full w-full rounded-none bg-white/[0.04]" />
        ) : probe && !probe.embeddable ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 text-center">
            {ogTitle || ogDesc || (ogImage && !ogImgFailed) ? (
              <div className="flex w-full max-w-[360px] flex-col overflow-hidden rounded-card bg-card text-left">
                {ogImage && !ogImgFailed && (
                  <img
                    src={ogImage}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setOgImgFailed(true)}
                    className="h-28 w-full object-cover"
                  />
                )}
                <div className="space-y-1 p-3.5">
                  {ogTitle && <p className="line-clamp-1 text-[13.5px] font-semibold text-foreground">{ogTitle}</p>}
                  {ogDesc && <p className="line-clamp-2 text-[12px] text-muted-foreground">{ogDesc}</p>}
                  <p className="pt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                    <Lamp tone={lampTone} size={13} />
                    <span>{probe.reason || "Live embed unavailable"}</span>
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex max-w-[320px] flex-col items-center gap-2.5">
                <div className="flex items-center gap-2 font-mono text-[12px] text-foreground">
                  <Lamp tone={lampTone} size={14} />
                  {statusCode ? `HTTP ${statusCode}` : "Preview unavailable"}
                  {probe.content_type && (
                    <span className="truncate text-muted-foreground">{probe.content_type.split(";")[0]}</span>
                  )}
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  {probe.reason || "This deployment cannot be embedded right now."}
                </p>
                {openHref && (
                  <a href={openHref} target="_blank" rel="noreferrer">
                    <Button variant="outline" size="sm">
                      Open site <ArrowUpRight />
                    </Button>
                  </a>
                )}
              </div>
            )}
          </div>
        ) : blockedDecision ? (
          <div className="flex max-w-[320px] flex-col items-center gap-2.5 p-5 text-center">
            <p className="text-[12.5px] text-muted-foreground">{blockedDecision.reason}</p>
            {openHref && (
              <a href={openHref} target="_blank" rel="noreferrer">
                <Button variant="outline" size="sm">
                  Open site <ArrowUpRight />
                </Button>
              </a>
            )}
          </div>
        ) : scale > 0 && candidateDecision?.ok && (
          <div className="relative overflow-hidden" style={{ width: width * scale, height: height * scale }}>
            <iframe
              key={`${candidateDecision.src}:${reload}`}
              src={candidateDecision.src}
              title="Live site preview"
              loading="lazy"
              tabIndex={-1}
              sandbox={candidateDecision.sandbox}
              referrerPolicy="no-referrer"
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white"
              style={{ width, height, transform: `scale(${scale})` }}
            />
          </div>
        )}
      </div>
    </section>
  );
}
