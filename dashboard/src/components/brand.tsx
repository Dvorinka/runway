// Brand and status primitives. The mark is a lit disc cut by a runway
// that leaves at an angle.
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
    <span className={cn("inline-flex items-center gap-[0.42em] text-foreground", className)}>
      <RunwayMark className="h-[1.2em] w-[1.2em]" />
      <span className="leading-none font-[680] tracking-[-0.04em]">runway</span>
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

/** Three dots lighting up in turn: loading and in progress. */
export function ApproachLights({
  count = 3,
  size = 5,
  className,
  label = "In progress",
}: {
  count?: number;
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <span role="status" aria-label={label} className={cn("rabbit inline-flex items-center", className)} style={{ gap: size * 0.8 }}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="lamp lamp-intent" style={{ width: size, height: size, ["--i" as string]: i * 2 }} />
      ))}
    </span>
  );
}
