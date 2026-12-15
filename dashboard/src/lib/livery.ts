// Livery: every project is painted in one hue, the way an airline
// paints its fleet, and gets a runway designator ("27L"). Both derive
// from the project id, so they never change when the project is renamed.
// Hues stay clear of orange (intent) and of the lighting colours, so a
// livery never reads as a status.

const HUES = [185, 215, 250, 280, 310, 340] as const;
const SIDES = ["", "L", "R", "C"] as const;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // murmur3 finaliser: FNV alone leaves similar ids in neighbouring bins.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export interface Livery {
  hue: number;
  /** Solid paint, readable on both themes. */
  paint: string;
  /** Two-stop gradient for tiles and covers. */
  from: string;
  to: string;
  designator: string;
}

export function livery(id: string | number): Livery {
  const h = hash(String(id));
  const hue = HUES[h % HUES.length];
  const heading = ((h >>> 8) % 36) + 1;
  return {
    hue,
    paint: `oklch(0.64 0.17 ${hue})`,
    from: `oklch(0.58 0.19 ${hue})`,
    to: `oklch(0.75 0.13 ${(hue + 30) % 360})`,
    designator: String(heading).padStart(2, "0") + SIDES[(h >>> 16) % SIDES.length],
  };
}
