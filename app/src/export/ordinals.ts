// Automatic ordinals: "1st 2nd 3rd 14th" → the two letters after a digit become small raised letters.
//
// In the font this is GSUB (calt, also ordn): four chain-context rules "digit + st|nd|rd|th" that swap
// both letters for superscript variants generated from the user's own drawn lowercase letters
// (scaled SUP_SCALE and lifted so the top of a cap-height letter would land on the cap height).
// The Type Preview uses the same rules through `ordinalMask`, so what you see is what the font does.
// Pure (no DOM).

import type { PathNode } from '../editor/types.ts';

/** Letters that have a superscript variant, in a fixed order. */
export const SUP_LETTERS = ['s', 't', 'n', 'd', 'r', 'h'] as const;
/** Letter pairs that follow a digit: 1st 2nd 3rd 4th. */
export const ORDINAL_PAIRS: readonly (readonly [string, string])[] = [['s', 't'], ['n', 'd'], ['r', 'd'], ['t', 'h']];
/** Superscript size relative to the drawn letter. */
export const SUP_SCALE = 0.6;

/** Font units the superscript is lifted: a scaled cap-height letter's top ends up on the cap height. */
export function supLift(capHeight: number): number {
  return Math.round(capHeight * (1 - SUP_SCALE));
}

/** Superscript copy of outline loops: scaled about the origin, then lifted. */
export function supLoops(loops: readonly PathNode[][], lift: number): PathNode[][] {
  const X = (x: number): number => Math.round(x * SUP_SCALE);
  const Y = (y: number): number => Math.round(y * SUP_SCALE + lift);
  return loops.map((l) => l.map((n) => ({ ...n, x: X(n.x), y: Y(n.y), ix: X(n.ix), iy: Y(n.iy), ox: X(n.ox), oy: Y(n.oy) })));
}

export const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';

/**
 * Which characters of a text run become superscripts. Left to right, a digit followed by one of the
 * ORDINAL_PAIRS marks the pair (the same matching the font's lookup does). `available(c)` says whether
 * the letter has a superscript variant (the font only substitutes letters that were drawn).
 */
export function ordinalMask(chars: readonly string[], available: (c: string) => boolean = () => true): boolean[] {
  const mask = new Array<boolean>(chars.length).fill(false);
  for (let i = 0; i + 2 < chars.length; i++) {
    if (!isDigit(chars[i])) continue;
    const a = chars[i + 1] as string;
    const b = chars[i + 2] as string;
    if (ORDINAL_PAIRS.some(([x, y]) => x === a && y === b) && available(a) && available(b)) {
      mask[i + 1] = true;
      mask[i + 2] = true;
      i += 2;
    }
  }
  return mask;
}
