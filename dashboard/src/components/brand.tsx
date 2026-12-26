// Brand and status primitives. The mark is a disc cut by a runway that
// leaves at an angle.
import { cn } from "@/lib/utils";

/** The mark's two pieces on a 256 grid. */
export const MARK = "M61.8 213.3A108 108 0 0 1 154.5 23.3ZM182.8 35.0A108 108 0 0 1 141.5 235.1Z";

export function RunwayMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="20 20 216 216"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      fill="var(--rw-intent)"
    >
      <path d={MARK} />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("page-title inline-flex items-center gap-[0.46em] text-foreground", className)}>
      <RunwayMark className="h-[1.2em] w-[1.2em]" />
      <span className="leading-none">runway</span>
    </span>
  );
}

export type Tone = "go" | "stop" | "hold" | "taxi" | "intent" | "off";

/** The status colour of a tone, for SVG. */
export const TONE_VAR: Record<Tone, string> = {
  go: "var(--rw-go)",
  stop: "var(--rw-stop)",
  hold: "var(--rw-hold)",
  taxi: "var(--rw-taxi)",
  intent: "var(--rw-intent)",
  off: "var(--rw-lamp-off)",
};

// What is drawn inside the circle, so a state never depends on its colour.
const GLYPH: Partial<Record<Tone, string>> = {
  go: "M4.9 8.3l2.1 2.1 4.1-4.5",
  stop: "M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6",
  hold: "M8 4.4v4.2M8 11.3v.2",
  taxi: "M8 4.8V8l2.1 1.4",
};

/** One status icon: a check, a cross, an exclamation mark, a clock, a
 *  spinner, or a dash for inactive. */
export function Lamp({
  tone,
  size = 14,
  className,
  label,
}: {
  tone: Tone;
  size?: number;
  /** Kept for callers; a moving tone always spins. */
  pulse?: boolean;
  className?: string;
  label?: string;
}) {
  const color = TONE_VAR[tone];
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("inline-block shrink-0", tone === "intent" && "spin", className)}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tone === "intent" ? (
        <>
          <circle cx="8" cy="8" r="6" stroke={color} strokeWidth="2" opacity="0.28" />
          <path d="M8 2a6 6 0 0 1 6 6" stroke={color} strokeWidth="2" />
        </>
      ) : tone === "off" ? (
        <>
          <circle cx="8" cy="8" r="6.2" stroke={color} strokeWidth="1.5" />
          <path d="M5.6 8h4.8" stroke={color} strokeWidth="1.5" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="7" fill={color} />
          <path d={GLYPH[tone]} stroke="var(--rw-inverse-ink)" strokeWidth="1.7" />
        </>
      )}
    </svg>
  );
}

/** Loading and in progress. */
export function ApproachLights({ size = 20, className, label = "In progress" }: { size?: number; className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={cn("inline-flex", className)}>
      <Lamp tone="intent" size={size} />
    </span>
  );
}
