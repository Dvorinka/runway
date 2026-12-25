// Livery: every project is painted in one flat hue. It derives from the
// project id, so it never changes when the project is renamed. Hues stay
// clear of orange and of the status colours, so paint never reads as a
// status.

const HUES = [185, 215, 250, 280, 310, 340] as const;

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
  /** Flat paint for avatars; white text on it passes 4.5:1. */
  paint: string;
  /** The same hue, dark and quiet, for the field behind a cover. */
  field: string;
}

export function livery(id: string | number): Livery {
  const hue = HUES[hash(String(id)) % HUES.length];
  return {
    paint: `oklch(0.52 0.14 ${hue})`,
    field: `oklch(0.34 0.07 ${hue})`,
  };
}
