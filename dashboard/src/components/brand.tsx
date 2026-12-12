// Brand + airfield-lighting primitives. The mark's geometry (a taxiway
// merging into the runway, the orange dot at the merge) is also the
// progress model used by FlightPath.
import { cn } from "@/lib/utils";

export function RunwayMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="24 30 192 192"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <g transform="translate(0 -14) rotate(22.5 120 120)">
        <g fill="none" stroke="currentColor" strokeWidth="20" strokeLinecap="round">
          <path d="M56 204 L196 64" />
          <path d="M44 160 C 94 160 122 140 150 110" />
        </g>
        <circle cx="150" cy="110" r="15" fill="var(--rw-intent)" />
      </g>
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <RunwayMark className="h-[1.35em] w-[1.35em]" />
      <span className="text-[1.05em] leading-none font-[750] tracking-[-0.03em]">runway</span>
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

/** One airfield light. `pulse` = beacon (something is in motion). */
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

/** Sequenced approach lights running toward the threshold: the
 *  in-progress indicator. */
export function ApproachLights({
  count = 5,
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
    <span role="status" aria-label={label} className={cn("rabbit inline-flex items-center", className)} style={{ gap: size * 0.8 }}>
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={cn("lamp", LAMP[tone])}
          style={{ width: size, height: size, ["--i" as string]: i }}
        />
      ))}
    </span>
  );
}
