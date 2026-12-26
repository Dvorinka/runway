// A deployed site as a still picture: the real page, scaled down, without
// controls. LivePreview is the version with controls.
import { api } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { Skeleton } from "@/components/ui";
import { useWidth } from "@/lib/useWidth";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

// These draw nothing until their script runs. Every other site is shown
// with scripts off: a preview that ran them would be counted as a visit by
// the site's own analytics, and by Runway's.
const NEEDS_SCRIPT = ["vite", "angular"];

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
export function useSite(deploymentId: string | null | undefined, primary = false) {
  const { data: probe, error } = useCached(
    deploymentId ? `/api/v1/deployments/${deploymentId}/preview${primary ? "?primary" : ""}` : null,
    () => api.deploymentPreview(deploymentId ?? "", primary),
    { ttl: 300_000 },
  );
  const src = probe?.embeddable ? http(probe.iframe_url) : null;
  // A page cannot frame itself, and a secure page cannot frame a plain one.
  const allowed =
    src && new URL(src).hostname !== window.location.hostname && !(window.location.protocol === "https:" && src.startsWith("http:"));
  return { probe, src: allowed ? src : deploymentId && !probe && !error ? undefined : null };
}

const http = (raw?: string | null) => (raw && /^https?:\/\//.test(raw) ? raw : null);

export function SiteThumb({
  deploymentId,
  primary = false,
  preset,
  label,
  pad = 0,
  pageWidth = 1280,
  scripts = NEEDS_SCRIPT.includes(preset ?? ""),
  className,
}: {
  /** The deployment to show; null shows only the label. */
  deploymentId: string | null | undefined;
  /** Ask for the project's own domain, when this is what it serves. */
  primary?: boolean;
  preset?: string | null;
  /** Said in place of the picture when there is none. */
  label: string;
  /** Room left clear on the left, in px, so a slanted edge cuts nothing. */
  pad?: number;
  /** How wide a window the site thinks it is in. */
  pageWidth?: number;
  /** Let the page run its own scripts. */
  scripts?: boolean;
  className?: string;
}) {
  const [ref, width, height] = useWidth<HTMLDivElement>();
  const seen = useSeen(ref);
  const [loaded, setLoaded] = useState(false);
  const { probe, src } = useSite(seen ? deploymentId : null, primary);
  const og = probe?.og;
  const scale = Math.max(0, width - pad) / pageWidth;

  return (
    <div ref={ref} aria-hidden className={cn("relative h-full w-full overflow-hidden bg-raised", className)}>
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
              sandbox={scripts ? "allow-scripts allow-same-origin" : "allow-same-origin"}
              referrerPolicy="no-referrer"
              onLoad={() => setLoaded(true)}
              className="absolute top-0 origin-top-left border-0 bg-white"
              style={{ left: pad, width: pageWidth, height: height / scale, transform: `scale(${scale})` }}
            />
          </div>
      ) : deploymentId && (!seen || src === undefined) ? (
        <Skeleton className="h-full w-full rounded-none" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-end justify-end gap-0.5 p-4 text-right text-[12.5px] text-muted-foreground">
          <span className="text-[13.5px] font-medium text-foreground">{og?.title || label}</span>
          {probe?.content_type ? (
            <span className="font-mono text-[12px]">
              {probe.status} {probe.content_type.split(";")[0]}
            </span>
          ) : (
            <span>{probe?.status && probe.status >= 400 ? `Answers with ${probe.status}` : "No picture of this site"}</span>
          )}
        </span>
      )}
    </div>
  );
}
