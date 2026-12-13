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
import { fieldRow, section } from '../ui/list.ts';
import { presentSheet, showAlert } from '../ui/overlay.ts';
import { cellGeometry, looksLikeSheet, lumaOf, SHEET_CELLS, SHEET_COLS, SHEET_H, SHEET_ROWS, SHEET_W, traceCell, type TraceSettings, type TracedCell } from './sheet.ts';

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
  if (!looksLikeSheet(img.naturalWidth, img.naturalHeight)) {
    await alertOk(
      'Not the Template Sheet',
      `This image is ${img.naturalWidth} × ${img.naturalHeight}. The sheet should be ${SHEET_COLS} cells wide and ${SHEET_ROWS} tall (the template is ${SHEET_W} × ${SHEET_H}). Use Procreate Template in the font menu, draw inside its cells without changing the canvas size, then export a PNG.`,
    );
    return;
  }
  // Work at one canonical size so the trace settings mean the same for any resolution.
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);
  ctx.drawImage(img, 0, 0, SHEET_W, SHEET_H);
  const luma = lumaOf(ctx.getImageData(0, 0, SHEET_W, SHEET_H).data, SHEET_W * SHEET_H);
  const existing = new Map((await listGlyphs(project.id)).map((g) => [g.char, g]));
  openPreview(project, luma, existing);
}

function openPreview(project: Project, luma: Uint8Array, existing: Map<string, Glyph>): void {
  const preview = h('canvas', { class: 'pc-preview' });
  preview.width = SHEET_COLS * PREVIEW_CELL;
  preview.height = SHEET_ROWS * PREVIEW_CELL;
  const status = h('div', { class: 'pc-status', text: 'Tracing…' });
  const slider = (min: number, max: number, value: number): HTMLInputElement => h('input', { attrs: { type: 'range', min: String(min), max: String(max), value: String(value) } });
  const threshold = slider(40, 160, 128);
  const smoothing = slider(0, 100, 20);
  const bearing = slider(0, 150, 50);
  const replaceBox = h('input', { class: 'pc-check', attrs: { type: 'checkbox' } });
  const replaceRow = h('label', { class: 'row' }, h('span', { class: 'row-label', text: 'Replace Drawn Glyphs' }), replaceBox);

  const content = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'pc-stage' }, preview, status),
    section(
      [fieldRow('Threshold', threshold), fieldRow('Smoothing', smoothing), fieldRow('Spacing', bearing)],
      'Trace',
      'Threshold: how dark a pixel must be to count as ink. Smoothing: higher means fewer points and rounder curves. Spacing: room left on each side of every letter.',
    ),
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
      ctx.setTransform(g.scale, 0, 0, -g.scale, ox + (PREVIEW_CELL - r.advanceWidth * g.scale) / 2, oy + g.baseline);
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
    status.textContent = found === 0 ? 'No black ink found. Is the drawing black on white? Try raising the threshold.' : `${found} letters found · ${skips} left alone`;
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
      const stop = Math.min(SHEET_CELLS.length, i + 8);
      for (; i < stop; i++) if (SHEET_CELLS[i] !== null) next[i] = traceCell(luma, SHEET_W, i, project, settings);
      results = next;
      paint();
      if (i < SHEET_CELLS.length) window.setTimeout(step, 0);
    };
    step();
  }
  const later = (fn: () => void): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fn, 120);
  };
  for (const el of [threshold, smoothing, bearing]) el.addEventListener('input', () => later(trace));
  replaceBox.addEventListener('change', () => paint());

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
      results = SHEET_CELLS.map((ch, i) => (ch === null ? null : traceCell(luma, SHEET_W, i, project, settings)));
      const todo: { r: TracedCell; ch: string }[] = [];
      results.forEach((r, i) => {
        const ch = SHEET_CELLS[i];
        if (r && ch != null && !skipped(ch)) todo.push({ r, ch });
      });
      if (!todo.length) {
        await alertOk('Nothing to Import', 'No new letters were found. Check the threshold, or turn on Replace Drawn Glyphs.');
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
