// Procreate template sheet: pure layout and tracing math (no DOM).
//
// The sheet is one image, 13 columns × 7 rows of square cells. The user draws
// one glyph per cell (black on white) in Procreate and exports a PNG. Because
// the app made the grid it knows exactly where each glyph's baseline, x-height
// and cap height are inside every cell, so no per-letter alignment is needed:
// a pixel's position maps straight to font units.
//
// Row layout (each group starts on a new row):
//   A–M / N–Z · a–m / n–z · 0–9 (+3 spare) · 25 symbols (+1 spare)

import { flatten } from '../editor/geometry.ts';
import { traceIso, vectorizeLoops } from '../editor/trace.ts';
import type { Contour, Pt } from '../editor/types.ts';
import type { Project } from '../library/model.ts';

export const SHEET_COLS = 13;
/** Rows of the current template. Sheets made before v1.10 have LEGACY_SHEET_ROWS (the importer pads them with blank paper). */
export const SHEET_ROWS = 8;
export const LEGACY_SHEET_ROWS = 7;
/** Cell edge in pixels at the canonical size (template and import both work at this size). */
export const CELL_PX = 320;
/** The exported template is drawn at this multiple of the canonical size (8320 x 4480). The importer works at any size by proportion. */
export const TEMPLATE_SCALE = 2;
export const SHEET_W = SHEET_COLS * CELL_PX;
export const SHEET_H = SHEET_ROWS * CELL_PX;
/** The em box (descender..ascender) fills this fraction of a cell's height. */
const EM_FILL = 0.78;
/** Pixels ignored at every cell edge so a stray border line or neighbour overspill is not traced. */
const EDGE_INSET = 5;
/** Highest usable threshold. All template guide/label colours are brighter (>= 168), so they can never be traced. */
export const MAX_THRESHOLD = 150;
/** Corner-label box (top-right of each cell, px from the cell's right/top edge): never traced. */
const LABEL_W = 80;
const LABEL_H = 46;

const upper = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const lower = [...'abcdefghijklmnopqrstuvwxyz'];
const digits = [...'0123456789'];
const symbols = [...`.,;:!?'"-_()[]{}/@&#%+=*$`];
/** Added in v1.10. They fill the spare cells the old sheet had (62-64, 90) and then start an extra last row, so every older cell keeps its place. */
const extras = [...'~\\€^<>©'];

/** Sheet cells in reading order; null = spare cell. */
export const SHEET_CELLS: readonly (string | null)[] = (() => {
  const out: (string | null)[] = [];
  for (const group of [upper, lower, digits, symbols]) {
    const rows = Math.ceil(group.length / SHEET_COLS);
    for (let i = 0; i < rows * SHEET_COLS; i++) out.push(group[i] ?? null);
  }
  // Legacy layout is 7 rows (91 cells). Fill its spare cells 62-64 and 90 with the new symbols, the rest go in row 8.
  const spare = [62, 63, 64, 90];
  extras.slice(0, spare.length).forEach((c, i) => { out[spare[i] as number] = c; });
  const rest = extras.slice(spare.length);
  for (let i = 0; i < SHEET_COLS; i++) out.push(rest[i] ?? null);
  return out;
})();

export interface CellGeometry {
  /** Pixels per font unit. */
  scale: number;
  /** y of the baseline inside a cell, in pixels from the cell top. */
  baseline: number;
}

/** Where the font metrics fall inside one cell, for this project's metrics. */
export function cellGeometry(p: Pick<Project, 'ascender' | 'descender'>, cell = CELL_PX): CellGeometry {
  const em = Math.max(1, p.ascender - p.descender);
  const scale = (cell * EM_FILL) / em;
  const pad = (cell - em * scale) / 2;
  return { scale, baseline: pad + p.ascender * scale };
}

/** Cell edge in pixels of a sheet image (or its brightness array) that is `imageW` wide. Sheets work by proportion, at any size. */
export function cellSizeOf(imageW: number): number {
  return imageW / SHEET_COLS;
}

/** Width of a sheet brightness array (7 rows of 13 square cells). */
export function sheetWidthOf(luma: ArrayLike<number>): number {
  return Math.round(Math.sqrt(luma.length / (SHEET_COLS * SHEET_ROWS))) * SHEET_COLS;
}

/** Working cell size for an imported sheet: the source resolution, kept between 1x and 2x the canonical cell. */
export function workCellFor(sourceWidth: number): number {
  return Math.max(CELL_PX, Math.min(2 * CELL_PX, Math.round(sourceWidth / SHEET_COLS)));
}

export function cellOrigin(index: number, cell = CELL_PX): Pt {
  return { x: (index % SHEET_COLS) * cell, y: Math.floor(index / SHEET_COLS) * cell };
}

/** How many rows of cells an image of this size holds (current 8, older sheets 7), or null when it is no sheet (proportions within 3%). */
export function sheetRowsOf(w: number, h: number): number | null {
  if (w <= 0 || h <= 0) return null;
  for (const rows of [SHEET_ROWS, LEGACY_SHEET_ROWS]) if (Math.abs(w / h / (SHEET_COLS / rows) - 1) < 0.03) return rows;
  return null;
}

/** Does an image of this size have the sheet's proportions (current or older sheet)? */
export function looksLikeSheet(w: number, h: number): boolean {
  return sheetRowsOf(w, h) !== null;
}

/** Brightness 0–255 of every pixel, composited over white (transparent = paper). */
export function lumaOf(data: Uint8ClampedArray, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const a = (data[i * 4 + 3] ?? 255) / 255;
    // Brightness = the BRIGHTEST channel. Black ink is dark in every channel, while the
    // template's blue guides keep a high blue channel, so guides read as paper, and ink
    // drawn (or antialiased) over a guide still reads as ink: no holes where letters cross
    // the baseline. (A hue test used to blank those pixels.)
    const m = Math.max(data[i * 4] ?? 255, data[i * 4 + 1] ?? 255, data[i * 4 + 2] ?? 255);
    const l = m * a + 255 * (1 - a);
    out[i] = Math.round(l);
  }
  return out;
}

/**
 * Blur strength (px at the canonical sheet size) for a source image of this width. An image
 * that is smaller than the sheet gets upscaled, which leaves stair-steps and noise correlated
 * over the upscale factor; a light Gaussian of about 0.4 source pixels removes it without
 * moving the edge noticeably. Sheets at or above full size need almost none.
 */
export function blurSigmaFor(sourceWidth: number): number {
  return Math.max(0.5, Math.min(2, (0.4 * SHEET_W) / Math.max(1, sourceWidth)));
}

/** Separable Gaussian blur of a brightness image (edges clamp to the border pixel). */
export function blurLuma(luma: Uint8Array, w: number, h: number, sigma: number): Uint8Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] = (k[i] as number) / sum;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += (k[i + r] as number) * (luma[row + Math.min(w - 1, Math.max(0, x + i))] as number);
      tmp[row + x] = a;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += (k[i + r] as number) * (tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] as number);
      out[y * w + x] = Math.round(a);
    }
  }
  return out;
}

/**
 * Otsu's method: the brightness that best separates ink from paper (maximises the
 * between-class variance of the histogram). Clamped to a sane range so a nearly blank
 * sheet cannot pick an extreme value. Samples every 3rd pixel for speed.
 */
export function otsuThreshold(luma: Uint8Array): number {
  const hist = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < luma.length; i += 3) {
    hist[luma[i] as number]!++;
    total++;
  }
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * (hist[t] as number);
  let wB = 0;
  let sumB = 0;
  let best = 128;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t] as number;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * (hist[t] as number);
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) {
      bestVar = v;
      best = t;
    }
  }
  return Math.max(60, Math.min(128, best));
}

export interface TraceSettings {
  /** Ink = brightness below this (0–255). */
  threshold: number;
  /** Curve-fit tolerance in pixels; larger = smoother, fewer points. */
  errorPx: number;
  /** Space kept on each side of the ink, in font units. */
  sideBearing: number;
}

export interface TracedCell {
  contours: Contour[];
  advanceWidth: number;
  /** Horizontal shift (font units) applied to move the ink to the side bearing; lets tests map back to the source. */
  shift: number;
}

/**
 * Trace one cell. Returns null when the cell holds no ink. Vertical position
 * comes from the template (baseline), horizontal position is normalised: the
 * ink's left edge is moved to `sideBearing` and the advance is ink + 2 bearings.
 */
export function traceCell(luma: Uint8Array, imageW: number, index: number, project: Pick<Project, 'ascender' | 'descender'>, s: TraceSettings): TracedCell | null {
  // Everything below is in pixels of THIS image: fixed pixel sizes (inset, label box, minimum
  // area, fit tolerance) are scaled by k so a 2x sheet traces exactly like a 1x one, only sharper.
  const cell = cellSizeOf(imageW);
  const k = cell / CELL_PX;
  const inset = Math.max(1, Math.round(EDGE_INSET * k));
  const labelW = LABEL_W * k;
  const labelH = LABEL_H * k;
  const o = cellOrigin(index, cell);
  const size = Math.round(cell) - 2 * inset;
  const limit = Math.min(s.threshold, MAX_THRESHOLD);
  // Grey field of the cell (guide/label areas forced to paper), contoured at sub-pixel
  // precision: the antialiased edge itself places the outline, so there is no staircase.
  const field = new Uint8Array(size * size).fill(255);
  let any = false;
  for (let y = 0; y < size; y++) {
    const row = (o.y + inset + y) * imageW + o.x + inset;
    for (let x = 0; x < size; x++) {
      // Skip the corner letter label by position.
      if (y + inset < labelH && x + inset >= cell - labelW) continue;
      const v = luma[row + x] as number;
      field[y * size + x] = v;
      if (v < limit) any = true;
    }
  }
  if (!any) return null;
  const g = cellGeometry(project, cell);
  // Mask pixel-corner (y down) -> font units (y up), x relative to the cell's left edge.
  const raw = vectorizeLoops(traceIso(field, size, size, limit), {
    toFont: (p) => ({ x: (p.x + inset) / g.scale, y: (g.baseline - (p.y + inset)) / g.scale }),
    errorPx: s.errorPx * k,
    minArea: 14 * k * k,
  });
  if (!raw.length) return null;
  let xMin = Infinity;
  let xMax = -Infinity;
  for (const c of raw) for (const p of flatten(c.nodes, true, 6)) {
    xMin = Math.min(xMin, p.x);
    xMax = Math.max(xMax, p.x);
  }
  const dx = s.sideBearing - xMin;
  for (const c of raw) for (const n of c.nodes) {
    n.x = Math.round(n.x + dx);
    n.ix = Math.round(n.ix + dx);
    n.ox = Math.round(n.ox + dx);
    n.y = Math.round(n.y);
    n.iy = Math.round(n.iy);
    n.oy = Math.round(n.oy);
  }
  return { contours: raw, advanceWidth: Math.round(xMax - xMin + 2 * s.sideBearing), shift: dx };
}
