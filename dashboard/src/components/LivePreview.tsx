import { cn } from "@/lib/utils";
import { ArrowUpRight } from "@/components/icons";
import { useEffect, useRef, useState } from "react";

const hostOf = (u: string) => u.replace(/^https?:\/\//, "");

/** The live site, rendered at desktop width and scaled into the card. */
export function LivePreview({ url, className }: { url: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setScale(e.contentRect.width / 1280);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${hostOf(url)}`}
      className={cn(
        "group relative block overflow-hidden rounded-card border border-border bg-raised",
        className,
      )}
    >
      <div ref={box} className="relative aspect-[16/10] w-full">
        <iframe
          src={url}
          title="Live preview"
          loading="lazy"
          tabIndex={-1}
          sandbox="allow-scripts allow-forms allow-popups allow-modals"
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white"
          style={{ width: 1280, height: 800, transform: `scale(${scale})` }}
        />
      </div>
      <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-[6px] bg-[#0f131a]/80 px-2 py-1 text-[12px] font-medium text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        Open site <ArrowUpRight className="h-3.5 w-3.5" />
      </span>
    </a>
  );
}
