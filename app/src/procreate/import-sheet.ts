// "Import Procreate Sheet": pick the exported PNG of the template sheet, trace
// every cell with live threshold / smoothing / spacing controls, preview all
// glyphs at once, then write them into the font on "Import".

import { GLYPH_SAVED } from '../editor/page.ts';
import { drawInk } from '../editor/render.ts';
import { emptyGlyph, hasShapes, type Glyph } from '../editor/types.ts';
import { loadImage, pickFile } from '../layers/import.ts';
import { newDrawingLayer, type DrawingLayer } from '../layers/model.ts';
import type { Project } from '../library/model.ts';
import { getGlyph, listGlyphs, putGlyph } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import type { PathNode } from '../editor/types.ts';
import { fieldRow, section } from '../ui/list.ts';
import { presentSheet, showAlert } from '../ui/overlay.ts';
import { blurLuma, blurSigmaFor, cellGeometry, lumaOf, sheetRowsOf, MAX_THRESHOLD, otsuThreshold, SHEET_CELLS, SHEET_COLS, SHEET_H, SHEET_ROWS, SHEET_W, sheetWidthOf, TEMPLATE_SCALE, traceCell, workCellFor, type TraceSettings, type TracedCell } from './sheet.ts';

const PREVIEW_CELL = 88;

/** Slider (0–100) → curve-fit tolerance in pixels. */
export const smoothingToError = (s: number): number => 0.4 + s * 0.02;

const alertOk = (title: string, message: string): Promise<unknown> => showAlert({ title, message, buttons: [{ label: 'OK', value: 'ok' }] });

/** Entry point from the glyph grid menu. */
/**
 * Open the file picker FIRST, straight from the tap (iOS refuses a picker opened after an
 * async step), then ask which font via `chooseProject` and import.
 */
export function startSheetImport(chooseProject: () => Promise<Project | null>): void {
  const picking = pickFile('image/png,image/jpeg,image/*');
  void (async () => {
    const file = await picking;
    if (!file) return;
    const project = await chooseProject();
    if (project) await importProcreateSheet(project, file);
  })();
}

export async function importProcreateSheet(project: Project, picked?: File): Promise<void> {
  const file = picked ?? (await pickFile('image/png,image/jpeg,image/*'));
  if (!file) return;
  let img: HTMLImageElement;
  try {
    img = await loadImage(file);
  } catch {
    await alertOk('Could Not Open Image', 'That file could not be read as an image.');
    return;
  }
  const srcRows = sheetRowsOf(img.naturalWidth, img.naturalHeight);
  if (srcRows === null) {
    await alertOk(
      'Not the Template Sheet',
      `This image is ${img.naturalWidth} × ${img.naturalHeight}. The sheet should be ${SHEET_COLS} cells wide and ${SHEET_ROWS} tall (the template is ${SHEET_W * TEMPLATE_SCALE} × ${SHEET_H * TEMPLATE_SCALE}). Use Procreate Template in the font menu, draw inside its cells without changing the canvas size, then export a PNG.`,
    );
    return;
  }
  // Work at the image's own resolution, kept between 1x and 2x the canonical sheet (trace settings
  // are scaled by proportion in traceCell). Rows are drawn one strip at a time: iPad Safari cannot
  // make one canvas as large as a 2x sheet.
  const cell = workCellFor(img.naturalWidth);
  const workW = cell * SHEET_COLS;
  const canvas = document.createElement('canvas');
  canvas.width = workW;
  canvas.height = cell;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Older 7-row sheets are padded with blank paper to the current 8 rows (their cells keep their places).
  const raw = new Uint8Array(workW * cell * SHEET_ROWS).fill(255);
  const srcRowH = img.naturalHeight / srcRows;
  for (let r = 0; r < srcRows; r++) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, workW, cell);
    ctx.drawImage(img, 0, r * srcRowH, img.naturalWidth, srcRowH, 0, 0, workW, cell);
    raw.set(lumaOf(ctx.getImageData(0, 0, workW, cell).data, workW * cell), r * workW * cell);
  }
  const luma = blurLuma(raw, workW, cell * SHEET_ROWS, blurSigmaFor((img.naturalWidth * SHEET_W) / workW));
  const existing = new Map((await listGlyphs(project.id)).map((g) => [g.char, g]));
  openPreview(project, luma, existing);
}

function openPreview(project: Project, luma: Uint8Array, existing: Map<string, Glyph>): void {
  const preview = h('canvas', { class: 'pc-preview' });
  preview.width = SHEET_COLS * PREVIEW_CELL;
  preview.height = SHEET_ROWS * PREVIEW_CELL;
  const status = h('div', { class: 'pc-status', text: 'Tracing…' });
  const slider = (min: number, max: number, value: number): HTMLInputElement => h('input', { class: 'pc-range', attrs: { type: 'range', min: String(min), max: String(max), value: String(value) } });
  // Threshold is picked automatically (Otsu) and only shown under Advanced.
  const autoThreshold = otsuThreshold(luma);
  const threshold = slider(40, MAX_THRESHOLD, autoThreshold);
  const sample = h('input', { class: 'row-input', attrs: { type: 'text', value: 'Hamburgefonstiv 0123456789 .,;:!?\'"-&@()', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' } });
  const sampleCanvas = h('canvas', { class: 'pc-sample' });
  sampleCanvas.width = 1200;
  sampleCanvas.height = 200;
  const advancedBox = h('input', { class: 'pc-check', attrs: { type: 'checkbox' } });
  const advancedRow = h('label', { class: 'row' }, h('span', { class: 'row-label', text: 'Advanced' }), advancedBox);
  const resetAuto = h('button', { class: 'pc-link', text: 'Reset to Auto', attrs: { type: 'button' } });
  const advanced = section([fieldRow('Threshold', threshold), h('div', { class: 'row' }, resetAuto)], undefined, 'Threshold: how dark a pixel must be to count as ink. Chosen automatically for your sheet; only change it if letters look too thin or too heavy.');
  advanced.style.display = 'none';
  advancedBox.addEventListener('change', () => (advanced.style.display = advancedBox.checked ? '' : 'none'));
  resetAuto.addEventListener('click', () => {
    threshold.value = String(autoThreshold);
    later(trace);
  });
  const smoothing = slider(0, 100, 0);
  const bearing = slider(0, 150, 50);
  const replaceBox = h('input', { class: 'pc-check', attrs: { type: 'checkbox' } });
  const replaceRow = h('label', { class: 'row' }, h('span', { class: 'row-label', text: 'Replace Drawn Glyphs' }), replaceBox);

  const content = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'pc-stage' }, preview, status),
    section(
      [fieldRow('Smoothing', smoothing), fieldRow('Spacing', bearing)],
      'Trace',
      'Tap any letter above to see it large, before and after smoothing, with its outline points. Smoothing: higher means fewer points and rounder curves. Spacing: room on each side of every letter (dotted lines in each box, and the sample word below).',
    ),
    section([fieldRow('Sample', sample), h('div', { class: 'row pc-sample-row' }, h('div', { class: 'pc-sample-scroll' }, sampleCanvas))], 'Spacing Preview'),
    section([advancedRow], undefined),
    advanced,
    section([replaceRow], 'Existing Glyphs', 'Off: letters already drawn in myFonts are left alone (shown faded) and only empty ones are filled. On: the sheet replaces them.'),
  );

  let results: (TracedCell | null)[] = [];
  let generation = 0;
  let timer = 0;
  const skipped = (ch: string): boolean => {
    const g = existing.get(ch);
    return !replaceBox.checked && g !== undefined && hasShapes(g);
  };

  function paint(): void {
    const ctx = preview.getContext('2d');
    if (!ctx) return;
    const ink = getComputedStyle(preview).color;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, preview.width, preview.height);
    const g = cellGeometry(project, PREVIEW_CELL);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(128,128,128,0.35)';
    SHEET_CELLS.forEach((ch, i) => {
      const ox = (i % SHEET_COLS) * PREVIEW_CELL;
      const oy = Math.floor(i / SHEET_COLS) * PREVIEW_CELL;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.strokeRect(ox + 0.5, oy + 0.5, PREVIEW_CELL, PREVIEW_CELL);
      if (ch === null) return;
      ctx.beginPath();
      ctx.moveTo(ox + 4, oy + g.baseline);
      ctx.lineTo(ox + PREVIEW_CELL - 4, oy + g.baseline);
      ctx.stroke();
      const r = results[i];
      if (!r) return;
      ctx.globalAlpha = skipped(ch) ? 0.3 : 1;
      const left = ox + (PREVIEW_CELL - r.advanceWidth * g.scale) / 2;
      // Side bearings: dotted lines at the left and right edge of the advance box.
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(255,59,48,0.8)';
      for (const lx of [left, left + r.advanceWidth * g.scale]) {
        ctx.beginPath();
        ctx.moveTo(lx, oy + 4);
        ctx.lineTo(lx, oy + PREVIEW_CELL - 4);
        ctx.stroke();
      }
      ctx.restore();
      ctx.setTransform(g.scale, 0, 0, -g.scale, left, oy + g.baseline);
      drawInk(ctx, { contours: r.contours, strokes: [] }, ink);
      ctx.globalAlpha = 1;
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let found = 0;
    let skips = 0;
    results.forEach((r, i) => {
      const ch = SHEET_CELLS[i];
      if (!r || ch == null) return;
      found++;
      if (skipped(ch)) skips++;
    });
    paintSample();
    status.textContent = found === 0 ? 'No black ink found. Is the drawing black on white? Try Advanced > Threshold.' : skips === found ? `${found} letters found, all already drawn. Turn on Replace Drawn Glyphs to import them.` : `${found} letters found · ${skips} left alone`;
  }

  /** Sample word set with the traced glyphs and their advances, so Spacing is visible. */
  function paintSample(): void {
    const ctx = sampleCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, sampleCanvas.width, sampleCanvas.height);
    const ink = getComputedStyle(sampleCanvas).color;
    const upm = project.unitsPerEm;
    const asc = project.ascender;
    const des = project.descender;
    const scale = (sampleCanvas.height * 0.8) / Math.max(1, asc - des);
    const base = sampleCanvas.height * 0.1 + asc * scale;
    // Pass 1 measures the whole sample so the canvas can grow wider than its field; the field then
    // scrolls left to right (high Spacing no longer cuts the sample off). Pass 2 paints.
    const advanceOf = (chr: string): { r: (typeof results)[number] | null; adv: number } => {
      if (chr === ' ') return { r: null, adv: upm * 0.3 * scale };
      const i = SHEET_CELLS.indexOf(chr);
      const r = i >= 0 ? (results[i] ?? null) : null;
      return { r, adv: r ? r.advanceWidth * scale : upm * 0.5 * scale };
    };
    let total = 24;
    for (const chr of sample.value) total += advanceOf(chr).adv;
    const w = Math.max(1200, Math.ceil(total));
    if (sampleCanvas.width !== w) sampleCanvas.width = w; // resizing also clears
    sampleCanvas.style.width = `${w / 2}px`; // 2x backing store: 200 px tall shows at 100 px
    sampleCanvas.style.height = `${sampleCanvas.height / 2}px`;
    ctx.clearRect(0, 0, sampleCanvas.width, sampleCanvas.height);
    let x = 12;
    for (const chr of sample.value) {
      const { r, adv } = advanceOf(chr);
      if (r) {
        ctx.setTransform(scale, 0, 0, -scale, x, base);
        drawInk(ctx, { contours: r.contours, strokes: [] }, ink);
      }
      x += adv;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  sample.addEventListener('input', paintSample);

  // Every letter on the sheet already has a drawing in this font (e.g. drawn in-app earlier), so
  // leaving "Replace Drawn Glyphs" off would import nothing. Switch it on once, and say so.
  let autoDone = false;
  function autoReplace(): void {
    if (autoDone) return;
    autoDone = true;
    const found = results.flatMap((r, i) => (r && SHEET_CELLS[i] != null ? [SHEET_CELLS[i] as string] : []));
    if (found.length && found.every((ch) => skipped(ch))) {
      replaceBox.checked = true;
      paint();
      status.textContent = `${found.length} letters found. They are already drawn in this font, so Replace Drawn Glyphs was turned on. Turn it off to keep your existing letters.`;
    }
  }

  /** Re-trace in small chunks so the sheet stays responsive; a newer run cancels an older one. */
  const currentSettings = (): TraceSettings => ({
    threshold: Number(threshold.value),
    errorPx: smoothingToError(Number(smoothing.value)),
    sideBearing: (Number(bearing.value) * project.unitsPerEm) / 1000,
  });
  function trace(): void {
    const mine = ++generation;
    const settings = currentSettings();
    const next: (TracedCell | null)[] = new Array(SHEET_CELLS.length).fill(null);
    let i = 0;
    const step = (): void => {
      if (mine !== generation) return;
      // Time budget (not a cell count) so a slider drag is never blocked for long.
      const t0 = performance.now();
      for (; i < SHEET_CELLS.length && performance.now() - t0 < 10; i++) if (SHEET_CELLS[i] !== null) next[i] = traceCell(luma, sheetWidthOf(luma), i, project, settings);
      results = next;
      if (i >= SHEET_CELLS.length || i % 13 < 4) paint();
      if (i < SHEET_CELLS.length) window.setTimeout(step, 0);
      else autoReplace();
    };
    step();
  }
  const later = (fn: () => void): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fn, 60);
  };
  for (const el of [threshold, smoothing, bearing]) el.addEventListener('input', () => later(trace));
  replaceBox.addEventListener('change', () => paint());
  preview.addEventListener('click', (e) => {
    const rect = preview.getBoundingClientRect();
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * SHEET_COLS);
    const rw = Math.floor(((e.clientY - rect.top) / rect.height) * SHEET_ROWS);
    const i = rw * SHEET_COLS + col;
    const ch = SHEET_CELLS[i];
    if (ch != null && col >= 0 && col < SHEET_COLS && rw >= 0 && rw < SHEET_ROWS) openDetail(project, luma, i, ch, currentSettings());
  });

  presentSheet({
    title: 'Import Sheet',
    content,
    doneLabel: 'Import',
    onCancel: () => void ++generation,
    onDone: async () => {
      window.clearTimeout(timer);
      // Trace everything synchronously with the current settings so what is saved matches the sliders.
      generation++;
      const settings = currentSettings();
      results = SHEET_CELLS.map((ch, i) => (ch === null ? null : traceCell(luma, sheetWidthOf(luma), i, project, settings)));
      const todo: { r: TracedCell; ch: string }[] = [];
      results.forEach((r, i) => {
        const ch = SHEET_CELLS[i];
        if (r && ch != null && !skipped(ch)) todo.push({ r, ch });
      });
      if (!todo.length) {
        await alertOk('Nothing to Import', 'No new letters were found. Turn on Replace Drawn Glyphs.');
        return false;
      }
      for (const { r, ch } of todo) {
        const g = (await getGlyph(project.id, ch)) ?? emptyGlyph(project.id, ch, project.unitsPerEm);
        applyTrace(g, r);
        await putGlyph(g, (all) => all.filter((x) => hasShapes(x)).length);
        window.dispatchEvent(new CustomEvent<Glyph>(GLYPH_SAVED, { detail: g }));
      }
      return true;
    },
  });
  trace();
}

/** Put traced contours into the glyph's first drawing layer, clearing any other drawn shapes. */
export function applyTrace(g: Glyph, r: TracedCell): void {
  let layer = g.layers.find((l): l is DrawingLayer => l.kind === 'drawing');
  if (!layer) {
    layer = newDrawingLayer('Drawing 1');
    g.layers.push(layer);
  }
  for (const l of g.layers) {
    if (l.kind !== 'drawing') continue;
    l.contours = [];
    l.strokes = [];
  }
  layer.contours = r.contours;
  g.activeLayerId = layer.id;
  g.advanceWidth = r.advanceWidth;
  g.complete = false;
  g.updatedAt = Date.now();
}

/**
 * Large before/after view of one letter: left = unsmoothed (slider 0), right = current
 * smoothing, each with its outline points (dots = points, lines = curve handles).
 */
function openDetail(project: Project, luma: Uint8Array, index: number, ch: string, settings: TraceSettings): void {
  const SIZE = 340;
  const g = cellGeometry(project, SIZE);
  const make = (label: string, s: TraceSettings): HTMLElement => {
    const r = traceCell(luma, sheetWidthOf(luma), index, project, s);
    const cv = h('canvas', { class: 'pc-detail' });
    const dpr = 2;
    cv.width = SIZE * dpr;
    cv.height = SIZE * dpr;
    const ctx = cv.getContext('2d');
    let points = 0;
    if (ctx && r) {
      const ink = getComputedStyle(cv).color;
      ctx.scale(dpr, dpr);
      ctx.strokeStyle = 'rgba(128,128,128,0.5)';
      ctx.beginPath();
      ctx.moveTo(8, g.baseline);
      ctx.lineTo(SIZE - 8, g.baseline);
      ctx.stroke();
      const left = (SIZE - r.advanceWidth * g.scale) / 2;
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255,59,48,0.85)';
      for (const lx of [left, left + r.advanceWidth * g.scale]) {
        ctx.beginPath();
        ctx.moveTo(lx, 8);
        ctx.lineTo(lx, SIZE - 8);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.setTransform(g.scale * dpr, 0, 0, -g.scale * dpr, left * dpr, g.baseline * dpr);
      drawInk(ctx, { contours: r.contours, strokes: [] }, ink);
      ctx.restore();
      const P = (x: number, y: number): [number, number] => [left + x * g.scale, g.baseline - y * g.scale];
      for (const c of r.contours) for (const n of c.nodes as PathNode[]) {
        points++;
        const [px, py] = P(n.x, n.y);
        for (const [hx, hy] of [[n.ix, n.iy], [n.ox, n.oy]] as const) {
          if (hx === n.x && hy === n.y) continue;
          const [qx, qy] = P(hx, hy);
          ctx.strokeStyle = 'rgba(0,122,255,0.6)';
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(qx, qy);
          ctx.stroke();
        }
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(px, py, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return h('div', { class: 'pc-detail-col' }, cv, h('div', { class: 'pc-detail-cap', text: `${label} · ${points} points` }));
  };
  const content = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'pc-detail-row' }, make('No smoothing', { ...settings, errorPx: smoothingToError(0) }), make('Current smoothing', settings)),
    h('div', { class: 'group-footer', text: 'Dots are outline points, blue lines are curve handles, red dotted lines are the side bearings. Fewer points means smoother, simpler letters.' }),
  );
  presentSheet({ title: `Letter “${ch}”`, content });
}
