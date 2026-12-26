// Two releases of one site on top of each other. The runway between them
// is the handle: drag it, click, or use the arrow keys.
import { SiteThumb } from "@/components/SiteThumb";
import { Segmented } from "@/components/ui";
import { Monitor } from "@/components/icons";
import { Smartphone } from "@/components/icons-extra";
import { useWidth } from "@/lib/useWidth";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

const LEAN = 0.3424;
const GAP = 22;
const clamp = (v: number) => Math.min(0.98, Math.max(0.02, v));

export interface Side {
  deploymentId: string;
  label: string;
  /** The commit it was built from. */
  detail: string;
  /** Optional preset hint; the preview probe also carries the deployment preset. */
  preset?: string | null;
}

export function CompareStage({ before, after }: { before: Side; after: Side }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState(0.08);
  const [drag, setDrag] = useState(false);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const moved = useRef(false);
  // It rolls to the middle once, which is how you learn that it moves.
  useEffect(() => {
    const t = window.setTimeout(() => !moved.current && setAt(0.5), 350);
    return () => window.clearTimeout(t);
  }, []);

  const height = width < 560 ? 280 : 396;
  const half = (height * LEAN) / 2;
  const x = at * width;
  const go = (v: number) => {
    moved.current = true;
    setAt(clamp(v));
  };
  const toPointer = (e: React.PointerEvent) => go((e.clientX - e.currentTarget.getBoundingClientRect().left) / width);
  const roll = drag ? undefined : "360ms cubic-bezier(0.2, 0.7, 0.2, 1)";
  const site = (s: Side) => (
    <div className={cn("mx-auto h-full", device === "phone" && "w-[300px] max-w-[70%]")}>
      <SiteThumb deploymentId={s.deploymentId} preset={s.preset} label={s.label} pageWidth={device === "phone" ? 390 : 1280} />
    </div>
  );

  return (
    <section aria-label="Compare the two releases">
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={`Compare: ${before.label} on the left, ${after.label} on the right`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at * 100)}
        aria-valuetext={`${Math.round(at * 100)}% ${before.label}, ${100 - Math.round(at * 100)}% ${after.label}`}
        className="relative cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-panel bg-raised"
        style={{ height }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          if (e.pointerType !== "touch") toPointer(e);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          setDrag(true);
          toPointer(e);
        }}
        onLostPointerCapture={() => setDrag(false)}
        onPointerUp={toPointer}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -0.04, ArrowDown: -0.04, ArrowRight: 0.04, ArrowUp: 0.04, PageDown: -0.2, PageUp: 0.2, Home: -1, End: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          go(at + step);
        }}
      >
        {width > 0 && (
          <>
            <div
              className="absolute inset-0"
              style={{
                clipPath: `polygon(0 0, ${x + half}px 0, ${x - half}px ${height}px, 0 ${height}px)`,
                transition: roll && `clip-path ${roll}`,
              }}
            >
              {site(before)}
            </div>
            <div
              className="absolute inset-0 bg-raised"
              style={{
                clipPath: `polygon(${x + half}px 0, ${width * 2}px 0, ${width * 2}px ${height}px, ${x - half}px ${height}px)`,
                transition: roll && `clip-path ${roll}`,
              }}
            >
              {site(after)}
            </div>
            <svg
              width={half * 2 + GAP}
              height={height}
              className="pointer-events-none absolute left-0 top-0 overflow-visible"
              style={{ transform: `translateX(${x - half - GAP / 2}px)`, transition: roll && `transform ${roll}` }}
              aria-hidden
            >
              <path d={`M${half * 2} 0h${GAP}L${GAP} ${height}H0z`} fill="var(--rw-canvas)" />
              <path d={`M${half * 2 + GAP / 2} 0L${GAP / 2} ${height}`} stroke="var(--rw-intent)" strokeWidth="3" strokeDasharray="14 11" />
              <g transform={`translate(${half + GAP / 2} ${height / 2})`}>
                <circle r="21" fill="var(--rw-intent)" />
                <path d="m-4-6-6 6 6 6M4-6l6 6-6 6" stroke="#140500" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            </svg>
          </>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 items-start gap-x-4 gap-y-3 text-[14px] sm:grid-cols-[1fr_auto_1fr]">
        <Caption side={before} />
        <div className="max-sm:order-last max-sm:col-span-2 max-sm:justify-self-center">
          <Segmented
            label="Screen"
            value={device}
            onChange={setDevice}
            options={[
              { value: "desktop", label: <Monitor />, title: "Desktop" },
              { value: "phone", label: <Smartphone />, title: "Phone" },
            ]}
          />
        </div>
        <Caption side={after} className="text-right" />
      </div>
    </section>
  );
}

function Caption({ side, className }: { side: Side; className?: string }) {
  return (
    <p className={cn("min-w-0", className)}>
      <span className="font-medium">{side.label}</span>
      <span className="block truncate text-[13.5px] text-muted-foreground">{side.detail}</span>
    </p>
  );
}
