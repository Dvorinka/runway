// Livery: every project has one quiet hue. It derives from the project id,
// so it never changes when the project is renamed. Hues stay clear of
// orange and of the status colours, so it never reads as a status.

const HUES = [195, 225, 255, 285, 325, 75] as const;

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

/** Tint and ink for a project's monogram. light-dark() follows the nearest
 *  color-scheme, so the same avatar works on the frame and on the page. */
export function livery(id: string | number): { background: string; color: string } {
  const h = HUES[hash(String(id)) % HUES.length];
  return {
    background: `light-dark(oklch(0.925 0.03 ${h}), oklch(0.36 0.055 ${h}))`,
    color: `light-dark(oklch(0.41 0.09 ${h}), oklch(0.9 0.05 ${h}))`,
  };
}
