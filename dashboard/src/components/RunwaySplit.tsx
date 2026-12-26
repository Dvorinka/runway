// Words, a runway, a picture. The dashes run while something is on it.
import { cn, cssVars } from "@/lib/utils";

export function RunwaySplit({
  height,
  pic,
  gap = 9,
  live,
  words,
  picture,
  className,
  ...props
}: {
  height: number;
  /** Width of the picture at its widest, as a share of the card. */
  pic: string;
  gap?: number;
  live?: boolean;
  words: React.ReactNode;
  picture: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children">) {
  const run = height * 0.3424;
  return (
    <div
      className={cn("split surface rounded-panel", className)}
      style={cssVars({ "--h": `${height}px`, "--pic": pic, "--gap": `${gap}px` })}
      {...props}
    >
      <div className="split-pic">{picture}</div>
      <div className="split-gap">
        <svg width={run + gap} height={height} className="absolute inset-0" aria-hidden>
          <path
            className={live ? "runway-live" : "runway-idle"}
            d={`M${gap / 2} ${height}L${run + gap / 2} 0`}
            strokeWidth={gap > 12 ? 3 : 2}
          />
        </svg>
      </div>
      <div className="split-words">{words}</div>
    </div>
  );
}
