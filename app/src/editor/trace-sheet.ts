// "Trace Image" sheet: pick a photo/scan, set the ink threshold with a live
// preview, choose what height the drawing should fill, then vectorize.

import type { Project } from '../library/model.ts';
import { h } from '../ui/dom.ts';
import { fieldRow, section } from '../ui/list.ts';
import { presentSheet } from '../ui/overlay.ts';
import { thresholdMask, vectorize } from './trace.ts';
import type { Contour } from './types.ts';

/** Images are traced at most this many pixels on the long side (speed vs. detail). */
const MAX_TRACE_PX = 600;

type FitTo = 'cap' | 'x' | 'em';

export interface TraceResult {
  contours: Contour[];
  /** Suggested advance width: ink width plus 5% of the em on each side. */
  advanceWidth: number;
}

export function openTraceSheet(project: Project, onTraced: (r: TraceResult) => void): void {
  const fileInput = h('input', { attrs: { type: 'file', accept: 'image/*' }, class: 'visually-hidden' });
  const preview = h('canvas', { class: 'trace-preview' });
  const pickBtn = h('button', { class: 'pill-btn', text: 'Choose Image…', on: { click: () => fileInput.click() } });
  const threshold = h('input', { attrs: { type: 'range', min: '10', max: '245', value: '128' } });
  const fitSelect = h(
    'select',
    { class: 'row-input' },
    h('option', { text: 'Cap height', attrs: { value: 'cap' } }),
    h('option', { text: 'x-height', attrs: { value: 'x' } }),
    h('option', { text: 'Ascender to descender', attrs: { value: 'em' } }),
  );
  const form = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'trace-stage' }, preview, pickBtn, fileInput),
    section([fieldRow('Threshold', threshold)], 'Ink', 'Pixels darker than the threshold become ink. The preview shows the result.'),
    section([h('label', { class: 'row' }, h('span', { class: 'row-label fixed', text: 'Fit height to' }), fitSelect)], 'Size'),
  );

  let image: ImageData | null = null;
  let mask: Uint8Array | null = null;

  const redraw = (): void => {
    if (!image) return;
    mask = thresholdMask(image.data, image.width, image.height, Number(threshold.value));
    preview.width = image.width;
    preview.height = image.height;
    const ctx = preview.getContext('2d');
    if (!ctx) return;
    const out = ctx.createImageData(image.width, image.height);
    for (let i = 0; i < mask.length; i++) {
      const v = mask[i] ? 0 : 255;
      out.data[i * 4] = v;
      out.data[i * 4 + 1] = v;
      out.data[i * 4 + 2] = v;
      out.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    preview.classList.add('ready');
    sheet.setDoneEnabled(true);
  };

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const k = Math.min(1, MAX_TRACE_PX / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * k));
    const hgt = Math.max(1, Math.round(bitmap.height * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hgt;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(bitmap, 0, 0, w, hgt);
    image = ctx.getImageData(0, 0, w, hgt);
    pickBtn.textContent = 'Choose Another Image…';
    redraw();
  });
  threshold.addEventListener('input', redraw);

  const sheet = presentSheet({
    title: 'Trace Image',
    content: form,
    doneLabel: 'Trace',
    onDone: () => {
      if (!image || !mask) return false;
      const r = traceMask(mask, image.width, image.height, project, fitSelect.value as FitTo);
      if (!r) return false;
      onTraced(r);
      return true;
    },
  });
  sheet.setDoneEnabled(false);
}

/**
 * Scale the ink's bounding box so its height matches the chosen metric and
 * its bottom sits on the baseline (or the descender for "ascender to
 * descender"); the left side bearing is 5% of the em.
 */
function traceMask(mask: Uint8Array, w: number, hgt: number, project: Project, fit: FitTo): TraceResult | null {
  let x0 = w;
  let y0 = hgt;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + 1);
    }
  }
  if (x1 < 0) return null;
  const target = fit === 'cap' ? project.capHeight : fit === 'x' ? project.xHeight : project.ascender - project.descender;
  const bottom = fit === 'em' ? project.descender : 0;
  const k = target / (y1 - y0);
  const lsb = Math.round(project.unitsPerEm * 0.05);
  const contours = vectorize(mask, w, hgt, {
    toFont: (p) => ({ x: lsb + (p.x - x0) * k, y: bottom + (y1 - p.y) * k }),
    minArea: 8,
  });
  // Fonts store whole units.
  for (const c of contours) for (const n of c.nodes) for (const key of ['x', 'y', 'ix', 'iy', 'ox', 'oy'] as const) n[key] = Math.round(n[key]);
  return { contours, advanceWidth: Math.round((x1 - x0) * k + lsb * 2) };
}
