import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function elapsed(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

export function duration(fromIso: string, toIso: string | null | undefined): string | null {
  if (!toIso) return null;
  const s = Math.max(0, Math.floor((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

export function firstLine(s?: string): string {
  return (s ?? "").split("\n")[0].trim();
}

export function fmtBytes(n: number): string {
  if (n >= 1 << 30) return `${(n / (1 << 30)).toFixed(1)} GB`;
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(0)} MB`;
  if (n >= 1 << 10) return `${(n / (1 << 10)).toFixed(0)} KB`;
  return `${n} B`;
}

/** "Today", "Yesterday", or a short date, for grouping lists by day. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: d.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

/** Split a newest-first list into consecutive day groups. */
export function groupByDay<T extends { created_at: string }>(items: T[]): { day: string; items: T[] }[] {
  const out: { day: string; items: T[] }[] = [];
  for (const it of items) {
    const day = dayLabel(it.created_at);
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(it);
    else out.push({ day, items: [it] });
  }
  return out;
}

/** Inline style that only sets CSS custom properties (`--i`, ...). */
export function cssVars(vars: Record<`--${string}`, string | number>): React.CSSProperties {
  // SAFETY: custom properties are valid declarations; React passes them through untouched.
  return vars as React.CSSProperties;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export function scrollIntoViewRespectingMotion(
  el: Element | null | undefined,
  options?: ScrollIntoViewOptions,
): void {
  el?.scrollIntoView({
    ...options,
    behavior: prefersReducedMotion() ? "auto" : (options?.behavior ?? "smooth"),
  });
}

/** An environment id as people say it. */
export function envName(id: string): string {
  if (id === "prod" || id === "production") return "Production";
  if (id === "preview") return "Preview";
  return id;
}

/** Ref for the current tab: brings it to the middle of a tab strip that scrolls. */
export function centerInStrip(el: HTMLElement | null) {
  const strip = el?.closest(".no-scrollbar");
  if (!el || !strip) return;
  const a = el.getBoundingClientRect();
  const b = strip.getBoundingClientRect();
  strip.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
}
