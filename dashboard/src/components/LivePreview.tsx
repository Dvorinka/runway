import { cn } from "@/lib/utils";
import { ArrowUpRight, Monitor, RefreshCw, Smartphone } from "@/components/icons";
import { Button, CopyButton } from "@/components/ui";
import { useEffect, useRef, useState } from "react";

const viewports = {
  desktop: { icon: Monitor, label: "Desktop", width: 1280, height: 800 },
  mobile: { icon: Smartphone, label: "Phone", width: 390, height: 700 },
} as const;

export function LivePreview({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState<keyof typeof viewports>("desktop");
  const [reload, setReload] = useState(0);
  const { width, height } = viewports[mode];
  const scale = Math.min(size.width / width, size.height / height, 1);
  let site: URL | null = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") site = parsed;
  } catch {
    // Keep an invalid address out of the preview and link.
  }
  const reason = !site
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

  return (
    <section aria-label="Site preview" className="min-w-0 self-start overflow-hidden rounded-card border border-border bg-raised">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
        <h3 className="text-[13px] font-semibold">Site preview</h3>
        <div className="flex items-center gap-0.5">
          {!reason && (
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
          mode === "mobile" && !reason ? "h-[clamp(260px,50vh,420px)]" : "aspect-[16/10]",
        )}
      >
        {reason ? (
          <p className="max-w-[30ch] px-4 text-center text-[13px] text-muted-foreground">{reason}</p>
        ) : scale > 0 && site && (
          <div className="relative overflow-hidden" style={{ width: width * scale, height: height * scale }}>
            <iframe
              key={`${site.href}:${reload}`}
              src={site.href}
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
      {site && (
        <a
          href={site.href}
          target="_blank"
          rel="noreferrer"
          title="Open the full site in a new tab, including sites that block embedding"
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
