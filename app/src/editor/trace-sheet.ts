// "Trace to Outline" sheet: optional step on a reference image. Shows the ink
// threshold with a live preview, then vectorizes the image into a drawing
// layer, exactly where the reference sits (position and size are kept).

import type { ReferenceLayer } from '../layers/model.ts';
import { h } from '../ui/dom.ts';
import { fieldRow, section } from '../ui/list.ts';
import { presentSheet } from '../ui/overlay.ts';
import { thresholdMask, vectorize } from './trace.ts';
import { rotatePt, type Contour } from './types.ts';

/** Images are traced at most this many pixels on the long side (speed vs. detail). */
const MAX_TRACE_PX = 800;

export function openTraceSheet(source: CanvasImageSource, layer: ReferenceLayer, onTraced: (contours: Contour[]) => void): void {
  const preview = h('canvas', { class: 'trace-preview ready' });
  const threshold = h('input', { attrs: { type: 'range', min: '10', max: '245', value: '128' } });
  const form = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'trace-stage' }, preview),
    section([fieldRow('Threshold', threshold)], 'Ink', 'Pixels darker than the threshold become ink. The new shapes are placed over the image where it sits now.'),
  );

  const dims = source instanceof HTMLImageElement ? { w: source.naturalWidth, h: source.naturalHeight } : { w: 1000, h: 1000 };
  const natW = dims.w || 1000;
  const natH = dims.h || 1000;
  const k = Math.min(1, MAX_TRACE_PX / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * k));
  const hgt = Math.max(1, Math.round(natH * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  const cctx = c.getContext('2d', { willReadFrequently: true });
  if (!cctx) return;
  cctx.fillStyle = '#fff';
  cctx.fillRect(0, 0, w, hgt);
  cctx.drawImage(source, 0, 0, w, hgt);
  const image = cctx.getImageData(0, 0, w, hgt);
  let mask = thresholdMask(image.data, w, hgt, 128);

  const redraw = (): void => {
    mask = thresholdMask(image.data, w, hgt, Number(threshold.value));
    preview.width = w;
    preview.height = hgt;
    const ctx = preview.getContext('2d');
    if (!ctx) return;
    const out = ctx.createImageData(w, hgt);
    for (let i = 0; i < mask.length; i++) {
      const v = mask[i] ? 0 : 255;
      out.data[i * 4] = v;
      out.data[i * 4 + 1] = v;
      out.data[i * 4 + 2] = v;
      out.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
  };
  threshold.addEventListener('input', redraw);
  redraw();

  presentSheet({
    title: 'Trace to Outline',
    content: form,
    doneLabel: 'Trace',
    onDone: () => {
      // Pixel (y down) -> font units: the image fills the layer rectangle.
      const contours = vectorize(mask, w, hgt, {
        toFont: (p) =>
          rotatePt(layer.x + (p.x / w) * layer.width, layer.y + layer.height - (p.y / hgt) * layer.height, { x: layer.x + layer.width / 2, y: layer.y + layer.height / 2 }, layer.rotation ?? 0),
        minArea: 8,
      });
      for (const ct of contours) for (const n of ct.nodes) for (const key of ['x', 'y', 'ix', 'iy', 'ox', 'oy'] as const) n[key] = Math.round(n[key]);
      if (!contours.length) return false;
      onTraced(contours);
      return true;
    },
  });
}
