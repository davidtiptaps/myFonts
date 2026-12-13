// Draws the Procreate template sheet (PNG): labelled guide lines, shaded small-letter zone,
// a letter label in each box corner and an instructions panel in the spare boxes. Everything is
// lighter than any import threshold, so it can stay visible when exporting from Procreate:
// only the black ink gets traced.

import type { Project } from '../library/model.ts';
import { canStreamPng, encodePng } from './png.ts';
import { CELL_PX, cellGeometry, cellOrigin, SHEET_CELLS, SHEET_COLS, SHEET_H, SHEET_ROWS, SHEET_W, TEMPLATE_SCALE } from './sheet.ts';

export function templateFileName(project: Pick<Project, 'name'>): string {
  return `${project.name.replace(/[^\w\- ]+/g, '').trim() || 'Font'} Procreate Template.png`;
}

/** Every colour below has brightness > 165, above the import's highest threshold (160), so none of it is ever traced. */
const C = {
  band: '#e8f0ff', // shaded zone: baseline up to x-height (where small letters live)
  capBand: '#f5f8ff', // very pale zone: x-height up to cap height
  base: '#8cb9ff',
  mid: '#bfd3f5',
  far: '#d9e3f7',
  grid: '#e4ebf7', // width grid
  label: '#98b2e0',
  text: '#a8a8a8',
  spare: '#f3f3f3',
  border: '#dcdcdc',
};
const FONT = '-apple-system, Helvetica, Arial, sans-serif';
const INSTR_CELL = 94; // first of the spare cells in the last row (instructions span three)
const LEGEND_CELL = 97; // the spare cell after them

/** Greedy word wrap using the context's current font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const t = cur ? `${cur} ${word}` : word;
    if (cur && ctx.measureText(t).width > maxW) {
      out.push(cur);
      cur = word;
    } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Draw the part of the template from canonical y `y0` (px at 1x, a cell-row boundary) that fits the
 * canvas, at `scale` x. All geometry below is written at the canonical 1x size (CELL_PX per cell);
 * the transform scales lines, text and shading together, so any scale is exactly proportional.
 */
export function drawTemplateBand(ctx: CanvasRenderingContext2D, project: Project, scale: number, y0: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, -y0 * scale);
  const g = cellGeometry(project);
  const line = (x0: number, y: number, x1: number, color: string, w: number, dash: number[] = []): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  };
  SHEET_CELLS.forEach((ch, i) => {
    const o = cellOrigin(i);
    if (ch === null) {
      // Spare cell: shaded so it is clear nothing is read from it.
      ctx.fillStyle = C.spare;
      ctx.fillRect(o.x, o.y, CELL_PX, CELL_PX);
      return;
    }
    const at = (units: number): number => o.y + g.baseline - units * g.scale;
    const x0 = o.x + 8;
    const x1 = o.x + CELL_PX - 8;
    // Shaded zones: pale up to cap height, stronger between baseline and x-height.
    ctx.fillStyle = C.capBand;
    ctx.fillRect(o.x, at(project.capHeight), CELL_PX, at(project.xHeight) - at(project.capHeight));
    ctx.fillStyle = C.band;
    ctx.fillRect(o.x, at(project.xHeight), CELL_PX, at(0) - at(project.xHeight));
    // Width reference: vertical lines every tenth of the em (the centre one a little stronger), so
    // letter widths and spacing can be judged. Pale like every other guide, never traced.
    const step = (CELL_PX * 0.78) / 10;
    for (let n = -6; n <= 6; n++) {
      const gx = o.x + CELL_PX / 2 + n * step;
      if (gx < o.x + 6 || gx > o.x + CELL_PX - 6) continue;
      ctx.strokeStyle = n === 0 ? C.mid : C.grid;
      ctx.lineWidth = n === 0 ? 1.5 : 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(gx, o.y + 4);
      ctx.lineTo(gx, o.y + CELL_PX - 4);
      ctx.stroke();
    }
    // Guide lines.
    line(x0, at(project.ascender), x1, C.far, 2, [10, 8]);
    line(x0, at(project.descender), x1, C.far, 2, [10, 8]);
    line(x0, at(project.capHeight), x1, C.mid, 2);
    line(x0, at(project.xHeight), x1, C.mid, 2);
    line(x0, at(0), x1, C.base, 4);
    // Small corner label: which letter this box is for.
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.font = `600 26px ${FONT}`;
    ctx.fillStyle = C.text;
    ctx.fillText(ch, o.x + CELL_PX - 12, o.y + 8);
    // Names of the lines, on the first box of every row only.
    if (i % SHEET_COLS === 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.font = `600 17px ${FONT}`;
      ctx.fillStyle = C.label;
      const name = (t: string, units: number): void => void ctx.fillText(t, x0 + 2, at(units) - 3);
      name('Ascender', project.ascender);
      name('Cap height', project.capHeight);
      name('x-height', project.xHeight);
      name('BASELINE', 0);
      name('Descender', project.descender);
    }
  });
  // Cell borders.
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  for (let x = 0; x <= SHEET_W; x += CELL_PX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, SHEET_H);
    ctx.stroke();
  }
  for (let y = 0; y <= SHEET_H; y += CELL_PX) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(SHEET_W, y);
    ctx.stroke();
  }
  // Instructions across the three spare cells in the digits row (nothing is read from spare cells).
  const io = cellOrigin(INSTR_CELL);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.text;
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText('HOW TO USE THIS SHEET', io.x + 20, io.y + 18);
  ctx.font = `500 19px ${FONT}`;
  const tips = [
    '1. Draw each letter in BLACK inside its own box.',
    '2. Stand every letter ON the thick blue BASELINE.',
    '3. Small letters reach up to x-height (top of the shaded band); capitals and numbers reach Cap height.',
    '4. Tails (g j p q y) hang below the baseline, down to Descender.',
    '5. The small letter in each box corner tells you which letter the box is for. The faint vertical lines are a width reference (one line = a tenth of the letter height).',
    'Blue lines, grid, shading and corner letters are ignored on import: only black ink is read. You can also hide this template layer in Procreate before exporting; a PNG with a transparent background imports fine.',
  ];
  let ty = io.y + 58;
  for (const t of tips) {
    for (const l of wrap(ctx, t, 3 * CELL_PX - 40)) {
      ctx.fillText(l, io.x + 20, ty);
      ty += 24;
    }
    ty += 4;
  }
  // Legend in the last spare cell.
  const lo = cellOrigin(LEGEND_CELL);
  ctx.font = `700 22px ${FONT}`;
  ctx.fillStyle = C.text;
  ctx.fillText('LINES', lo.x + 16, lo.y + 14);
  ctx.font = `500 19px ${FONT}`;
  const rows: [string, string, number, number[]][] = [
    ['Ascender / Descender (tall & tail limit)', C.far, 2, [10, 8]],
    ['Cap height / x-height', C.mid, 2, []],
    ['Baseline: letters sit on this', C.base, 4, []],
  ];
  let ly = lo.y + 52;
  for (const [text, color, w, dash] of rows) {
    line(lo.x + 16, ly + 11, lo.x + 56, color, w, dash);
    for (const l of wrap(ctx, text, CELL_PX - 80)) {
      ctx.fillStyle = C.text;
      ctx.fillText(l, lo.x + 66, ly);
      ly += 23;
    }
    ly += 10;
  }
  ctx.fillStyle = C.band;
  ctx.fillRect(lo.x + 16, ly, 40, 22);
  ctx.fillStyle = C.text;
  ctx.fillText('Small-letter zone', lo.x + 66, ly + 1);
  ly += 32;
  line(lo.x + 16, ly + 11, lo.x + 56, C.grid, 2);
  ctx.fillStyle = C.text;
  ctx.fillText('Width grid (1/10 em)', lo.x + 66, ly + 1);
}

/** Template pixel size for the current browser: 2x when it can stream a PNG, else 1x (one canvas). */
export function templateSize(): { scale: number; width: number; height: number } {
  const scale = canStreamPng() ? TEMPLATE_SCALE : 1;
  return { scale, width: SHEET_W * scale, height: SHEET_H * scale };
}

/**
 * The template PNG. At 2x (8320 x 4480) it is drawn and encoded one row of cells at a time, because
 * iPad Safari cannot make a canvas that large in one piece.
 */
export async function templateBlob(project: Project): Promise<Blob> {
  const { scale } = templateSize();
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W * scale;
  canvas.height = CELL_PX * scale;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available.');
  if (scale === 1) {
    // Fallback: whole sheet in one canvas, rendered row by row onto it.
    const full = document.createElement('canvas');
    full.width = SHEET_W;
    full.height = SHEET_H;
    const fctx = full.getContext('2d');
    if (!fctx) throw new Error('Canvas is not available.');
    for (let r = 0; r < SHEET_ROWS; r++) {
      drawTemplateBand(ctx, project, 1, r * CELL_PX);
      fctx.drawImage(canvas, 0, r * CELL_PX);
    }
    return new Promise((resolve, reject) => full.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the template image.'))), 'image/png'));
  }
  return encodePng(canvas.width, Array.from({ length: SHEET_ROWS }, () => canvas.height), (r) => {
    drawTemplateBand(ctx, project, scale, r * CELL_PX);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  });
}
