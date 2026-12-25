// Brand + lamp primitives. The mark is a lit runway lamp: a flat orange
// disc with a runway cut out of it, narrowing toward the horizon. The two
// shapes it is made of, the disc and the taper, carry the whole dashboard.
import { cn } from "@/lib/utils";

const DISC = "M66 216.4A108 108 0 1 1 190 216.4L135 74H121Z";
const DASH = "M120.9 150H135.1L140.2 216H115.8Z";
const DASHES = [
  "M124.5 104H131.5L132.9 122H123.1Z",
  "M121.9 138H134.1L136.2 164H119.8Z",
  "M118.5 182H137.5L140.2 216H115.8Z",
];

/** `detailed` draws the full centreline; leave it off below about 40px,
 *  where the dashes would blur into a line. */
export function RunwayMark({
  className,
  title,
  detailed,
  rolling,
}: {
  className?: string;
  title?: string;
  detailed?: boolean;
  /** Something is deploying: the centreline blinks. */
  rolling?: boolean;
}) {
  return (
    <svg
      viewBox="20 20 216 200"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      fill="var(--rw-intent)"
    >
      <path d={DISC} />
      {(detailed ? DASHES : [DASH]).map((d) => (
        <path key={d} d={d} className={rolling ? "beacon" : undefined} />
      ))}
    </svg>
  );
}

export function Wordmark({ className, rolling }: { className?: string; rolling?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <RunwayMark className="h-[1.3em] w-[1.4em]" rolling={rolling} />
      <span className="text-[1.05em] leading-none font-[700] tracking-[-0.03em]">runway</span>
    </span>
  );
}

export type Tone = "go" | "stop" | "hold" | "taxi" | "intent" | "off";

const LAMP: Record<Tone, string> = {
  go: "lamp-go",
  stop: "lamp-stop",
  hold: "lamp-hold",
  taxi: "lamp-taxi",
  intent: "lamp-intent",
  off: "lamp-off",
};

/** The status colour of a tone, for SVG. */
export const TONE_VAR: Record<Tone, string> = {
  go: "var(--rw-go)",
  stop: "var(--rw-stop)",
  hold: "var(--rw-hold)",
  taxi: "var(--rw-taxi)",
  intent: "var(--rw-intent)",
  off: "var(--rw-lamp-off)",
};

/** One lamp. `pulse` = beacon (something is in motion). */
export function Lamp({
  tone,
  size = 8,
  pulse,
  className,
  label,
}: {
  tone: Tone;
  size?: number;
  pulse?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("lamp", LAMP[tone], pulse && "beacon", className)}
      style={{ width: size, height: size }}
    />
  );
}

/** Centreline dashes running toward you: the in-progress indicator. */
export function ApproachLights({
  count = 4,
  size = 5,
  tone = "intent",
  className,
  label = "In progress",
}: {
  count?: number;
  size?: number;
  tone?: Tone;
  className?: string;
  label?: string;
}) {
  return (
    <span role="status" aria-label={label} className={cn("rabbit inline-flex items-center", className)} style={{ gap: size * 0.6 }}>
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={cn("lamp rounded-[1px]!", LAMP[tone])}
          style={{ width: size * (1 + i * 0.35), height: size * (0.4 + i * 0.16), ["--i" as string]: i }}
        />
      ))}
    </span>
  );
}
