// Draws the Procreate template sheet (PNG): labelled guide lines, shaded small-letter zone,
// a ghost letter in every box and an instructions panel in the spare boxes. Everything is
// lighter than any import threshold, so it can stay visible when exporting from Procreate:
// only the black ink gets traced.

import type { Project } from '../library/model.ts';
import { CELL_PX, cellGeometry, cellOrigin, SHEET_CELLS, SHEET_COLS, SHEET_H, SHEET_W } from './sheet.ts';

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
  label: '#98b2e0',
  ghost: '#d6d6d6',
  text: '#a8a8a8',
  spare: '#f3f3f3',
  border: '#dcdcdc',
};
const FONT = '-apple-system, Helvetica, Arial, sans-serif';
/** Helvetica-ish proportions, so the ghost letter can be scaled to the project's own heights. */
const GHOST_CAP = 0.716;
const GHOST_X = 0.523;
const INSTR_CELL = 62; // first of the three spare cells in the digits row
const LEGEND_CELL = 90; // the spare cell after the symbols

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

export function drawTemplate(canvas: HTMLCanvasElement, project: Project): void {
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);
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
    // Ghost letter showing size and position (lowercase sized by x-height, the rest by cap height).
    const isLower = ch >= 'a' && ch <= 'z';
    const size = isLower ? (project.xHeight * g.scale) / GHOST_X : (project.capHeight * g.scale) / GHOST_CAP;
    ctx.font = `400 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.ghost;
    ctx.fillText(ch, o.x + CELL_PX / 2, at(0));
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
  ctx.font = `500 21px ${FONT}`;
  const tips = [
    '1. Draw each letter in BLACK inside its own box.',
    '2. Stand every letter ON the thick blue BASELINE.',
    '3. Small letters reach up to x-height (top of the shaded band); capitals and numbers reach Cap height.',
    '4. Tails (g j p q y) hang below the baseline, down to Descender.',
    '5. The light-gray ghost letter shows roughly the size and place. Trace it or ignore it.',
    'Blue lines, shading and ghost letters are ignored on import: only black ink is read.',
  ];
  let ty = io.y + 62;
  for (const t of tips) {
    for (const l of wrap(ctx, t, 3 * CELL_PX - 40)) {
      ctx.fillText(l, io.x + 20, ty);
      ty += 27;
    }
    ty += 5;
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
}

export function templateBlob(project: Project): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawTemplate(canvas, project);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the template image.'))), 'image/png'));
}
