// A deployed site as a still picture: the real page, scaled down, without
// controls. LivePreview is the version with controls.
import { api } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { Skeleton } from "@/components/ui";
import { useWidth } from "@/lib/useWidth";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { decideSiteFrame, parseHttpUrl, scriptsRequired, siteThumbFallback, siteThumbPad, siteThumbSkeleton } from "@/lib/preview";

function useSeen<T extends HTMLElement>(ref: React.RefObject<T | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/** What a deployment's site can be shown as: its address when it can be
 *  framed here, null when it cannot, undefined while that is being asked. */
export function useSite(
  deploymentId: string | null | undefined,
  primary = false,
  opts: { scripts?: boolean; preset?: string | null } = {},
) {
  const { data: probe, error } = useCached(
    deploymentId ? `/api/v1/deployments/${deploymentId}/preview${primary ? "?primary" : ""}` : null,
    () => api.deploymentPreview(deploymentId ?? "", primary),
    { ttl: 300_000 },
  );
  const scripts = scriptsRequired({
    scripts: opts.scripts,
    preset: opts.preset,
    probePreset: probe?.preset,
  });
  const decision = probe?.embeddable
    ? decideSiteFrame(probe.iframe_url, probe.display_url, { scripts })
    : null;
  const src = decision?.ok ? decision.src : null;
  return {
    probe,
    error,
    decision,
    src: decision && !decision.ok
      ? null
      : src ?? (deploymentId && probe === undefined && !error ? undefined : null),
  };
}

export function SiteThumb({
  deploymentId,
  primary = false,
  preset,
  label,
  slantHeight,
  pageWidth = 1280,
  scripts,
  className,
}: {
  /** The deployment to show; null shows only the label. */
  deploymentId: string | null | undefined;
  /** Ask for the project's own domain, when this is what it serves. */
  primary?: boolean;
  preset?: string | null;
  /** Said in place of the picture when there is none. */
  label: string;
  /** Height of the enclosing RunwaySplit, used to derive padding for its slant. */
  slantHeight?: number | null;
  /** How wide a window the site thinks it is in. */
  pageWidth?: number;
  /** Force the script-dependent fallback in addition to preset/probe metadata. */
  scripts?: boolean;
  className?: string;
}) {
  const [ref, width, height] = useWidth<HTMLDivElement>();
  const seen = useSeen(ref);
  const [loaded, setLoaded] = useState(false);
  const { probe, src, decision, error } = useSite(seen ? deploymentId : null, primary, { scripts, preset });
  const og = probe?.og;
  const fallback = siteThumbFallback(decision, probe);
  const pad = slantHeight ? siteThumbPad(slantHeight, width, pageWidth) : 0;
  const scale = Math.max(0, width - pad) / pageWidth;
  const openHref =
    decision && !decision.ok
      ? decision.openUrl
      : parseHttpUrl(probe?.display_url)?.href ?? null;

  return (
    <div ref={ref} className={cn("relative h-full w-full overflow-hidden bg-raised", className)}>
      {src && scale > 0 ? (
          <div className={cn("pointer-events-none absolute inset-0 transition-opacity duration-300", !loaded && "opacity-0")}>
            {pad > 0 && (
              // The left edge of the page again, pulled wide, so its own
              // colours run on under the slant. Scripts are never needed.
              <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: Math.ceil(pad) + 1 }}>
                <iframe
                  src={src}
                  title=""
                  tabIndex={-1}
                  loading="lazy"
                  sandbox=""
                  referrerPolicy="no-referrer"
                  className="absolute left-0 top-0 origin-top-left border-0"
                  style={{ width: pageWidth, height: height / scale, transform: `scale(${pad / 4}, ${scale})` }}
                />
              </span>
            )}
            <iframe
              key={src}
              src={src}
              title=""
              tabIndex={-1}
              loading="lazy"
              sandbox={decision?.ok ? decision.sandbox : ""}
              referrerPolicy="no-referrer"
              onLoad={() => setLoaded(true)}
              className="absolute top-0 origin-top-left border-0 bg-white"
              style={{ left: pad, width: pageWidth, height: height / scale, transform: `scale(${scale})` }}
            />
          </div>
      ) : siteThumbSkeleton(deploymentId, seen, probe, error) ? (
        <Skeleton className="h-full w-full rounded-none" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-end justify-end gap-0.5 p-4 text-right text-[12.5px] text-muted-foreground">
          <span className="text-[13.5px] font-medium text-foreground">{og?.title || label}</span>
          {fallback.reason && <span>{fallback.reason}</span>}
          {fallback.status !== null && (
            <span className="font-mono text-[12px]">
              {fallback.status}
              {fallback.contentType ? ` ${fallback.contentType}` : ""}
            </span>
          )}
          {!fallback.reason && fallback.status === null && (
            <span>No picture of this site</span>
          )}
          {openHref && (
            <a
              href={openHref}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto relative z-10 mt-1 inline-flex h-7 items-center rounded-control bg-canvas px-2.5 text-[12px] font-medium text-foreground hover:bg-raised"
            >
              Open site
            </a>
          )}
        </span>
      )}
    </div>
  );
}
