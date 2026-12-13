// Letter colour helpers for the Type Preview: HSV <-> hex and the recent-colours list. Pure (no DOM), unit-tested.

export interface Hsv {
  /** Hue, degrees 0..360. */
  h: number;
  /** Saturation 0..1. */
  s: number;
  /** Value (brightness) 0..1. */
  v: number;
}

/** The fixed presets: true black, solid blue, green, red. */
export const PRESET_COLORS = ['#000000', '#0000ff', '#00a000', '#ff0000'] as const;

export const isHex = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

export function hsvToHex({ h, s, v }: Hsv): string {
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  const to = (n: number): string => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** `#rrggbb` -> PDF/SVG-friendly 0..1 components. */
export function hexToRgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Put `c` first in the recents (no duplicates, presets excluded, at most `max`). */
export function pushRecent(list: readonly string[], c: string, max = 8): string[] {
  const k = c.toLowerCase();
  if ((PRESET_COLORS as readonly string[]).includes(k)) return [...list];
  return [k, ...list.filter((x) => x !== k)].slice(0, max);
}
