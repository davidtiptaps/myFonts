// Typing-preview text layout. Pure (no DOM) so it is unit-tested in Node.
//
// Units: `size` is the em height in CSS pixels, `tracking` is extra space after
// every character as a fraction of the em, `advance(c)` is the glyph's advance in
// font units and `unitsPerEm` converts it to ems. Kerning (optional) shifts a glyph
// by the pair value against the previous glyph on the same line.

import { ordinalMask, SUP_SCALE } from '../export/ordinals.ts';

export interface LayoutOptions {
  /** Which letters have a superscript variant (drawn glyphs). When set, "1st 2nd 3rd 14th" lay out with raised small letters like the exported font. */
  ordinals?: (char: string) => boolean;
  advance: (char: string) => number;
  unitsPerEm: number;
  size: number;
  tracking: number;
  /** Line width available, px. Lines wrap at spaces; a word wider than a line breaks mid-word. */
  maxWidth: number;
  /** Kerning in font units between two adjacent characters (negative = tighter). Omit for none. */
  kern?: (left: string, right: string) => number;
}

export interface PlacedGlyph {
  char: string;
  /** True for an automatic ordinal letter: drawn at SUP_SCALE and lifted. */
  sup?: boolean;
  /** Left edge of the glyph's advance box, px from the left of the line. */
  x: number;
  /** Zero-based line index. */
  line: number;
}

export interface TextLayout {
  glyphs: PlacedGlyph[];
  lineCount: number;
}

/** Greedy word wrap. Explicit "\n" always breaks; spaces that would overflow are dropped at the wrap. */
export function layoutText(text: string, o: LayoutOptions): TextLayout {
  const step = (c: string, sup = false): number => ((o.advance(c) * (sup ? SUP_SCALE : 1)) / o.unitsPerEm + o.tracking) * o.size;
  const kernPx = (l: string | undefined, r: string): number => (l && o.kern ? (o.kern(l, r) / o.unitsPerEm) * o.size : 0);
  const glyphs: PlacedGlyph[] = [];
  let line = 0;

  for (const [pi, para] of text.split('\n').entries()) {
    if (pi > 0) line++;
    let x = 0;
    let prev: string | undefined; // previous character on this line
    const paraChars = [...para];
    const mask = o.ordinals ? ordinalMask(paraChars, o.ordinals) : [];
    let at = 0; // index of the next character within paraChars
    const supAt = (): boolean => mask[at] === true;
    // Tokens alternate runs of spaces and runs of non-space characters.
    for (const token of para.match(/ +|[^ ]+/g) ?? []) {
      const chars = [...token];
      const isSpace = token.startsWith(' ');
      let width = 0;
      const base = at;
      chars.forEach((c, i) => {
        const sup = mask[base + i] === true;
        const before = i > 0 ? chars[i - 1] : prev;
        width += step(c, sup) + (sup || mask[base + i - 1] === true ? 0 : kernPx(before, c));
      });
      if (isSpace) {
        for (const c of chars) {
          const w = step(c);
          if (x + w > o.maxWidth && x > 0) {
            // Wrap: the rest of the spaces vanish at the line end.
            line++;
            x = 0;
            prev = undefined;
            break;
          }
          x += kernPx(prev, c);
          glyphs.push({ char: c, x, line });
          x += w;
          prev = c;
        }
        at = base + chars.length;
        continue;
      }
      if (x > 0 && x + width > o.maxWidth) {
        line++;
        x = 0;
        prev = undefined;
      }
      for (const c of chars) {
        const sup = supAt();
        const w = step(c, sup);
        // A single word longer than the line: break inside it.
        if (x > 0 && x + w > o.maxWidth) {
          line++;
          x = 0;
          prev = undefined;
        }
        x += sup || mask[at - 1] === true ? 0 : kernPx(prev, c);
        glyphs.push(sup ? { char: c, sup, x, line } : { char: c, x, line });
        x += w;
        prev = c;
        at++;
      }
    }
  }
  return { glyphs, lineCount: line + 1 };
}

/** Pick black or white ink for a `#rrggbb` background (WCAG relative luminance). */
export function inkFor(bg: string): '#000000' | '#ffffff' {
  const m = /^#([0-9a-f]{6})$/i.exec(bg);
  if (!m) return '#000000';
  const n = parseInt(m[1] as string, 16);
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.18 ? '#000000' : '#ffffff';
}

/** "My Font" → "My Font Preview.png", without characters iPadOS or Windows dislike in file names. */
export function previewFileName(projectName: string): string {
  const clean = projectName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean || 'Font'} Preview.png`;
}
