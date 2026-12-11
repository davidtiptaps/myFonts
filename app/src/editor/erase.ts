// Eraser: remove ink under a swept round tip.
//
// Without a polygon-clipping library, the shapes the eraser touches are
// rasterized together (nonzero fill, so holes work), the eraser sweep is cut
// out with `destination-out`, and the remaining ink is traced back into
// curves with the bitmap tracer. Shapes the eraser never touches are left
// exactly as they were.

import { appendPath } from './render.ts';
import { distToSegment, flatten, pointInPolygon } from './geometry.ts';
import { vectorize } from './trace.ts';
import type { Contour, Pt, Shapes } from './types.ts';

/** Longest side of the working bitmap. */
const MAX_PX = 1600;

/** Does the eraser sweep (radius r) touch this polygon's edge or lie inside it? */
function touches(poly: readonly Pt[], closed: boolean, sweep: readonly Pt[], r: number): boolean {
  if (closed && sweep.some((p) => pointInPolygon(p, poly))) return true;
  for (let i = 0; i < poly.length - (closed ? 0 : 1); i++) {
    const a = poly[i] as Pt;
    const b = poly[(i + 1) % poly.length] as Pt;
    if (sweep.some((p) => distToSegment(p, a, b) <= r)) return true;
  }
  return false;
}

/** Resample a polyline so consecutive points are at most `step` apart. */
function resample(path: readonly Pt[], step: number): Pt[] {
  const out: Pt[] = [];
  path.forEach((p, i) => {
    const prev = path[i - 1];
    if (prev) {
      const n = Math.ceil(Math.hypot(p.x - prev.x, p.y - prev.y) / step);
      for (let k = 1; k < n; k++) out.push({ x: prev.x + ((p.x - prev.x) * k) / n, y: prev.y + ((p.y - prev.y) * k) / n });
    }
    out.push(p);
  });
  return out;
}

/**
 * Erase along `path` (font units) with a round tip of diameter `width` from the
 * layer's shapes. Mutates `shapes`; returns true when anything changed.
 */
export function eraseFrom(shapes: Shapes, path: readonly Pt[], width: number): boolean {
  if (!path.length) return false;
  const r = width / 2;
  const sweep = resample(path, Math.max(1, r / 2));
  const hitContours = shapes.contours.filter((c) => touches(flatten(c.nodes, true, 12), true, sweep, r));
  const hitStrokes = shapes.strokes.filter((s) => {
    const line = flatten(s.nodes, false, 12);
    if (line.length === 1) return sweep.some((p) => Math.hypot(p.x - (line[0] as Pt).x, p.y - (line[0] as Pt).y) <= r + s.width / 2);
    // A stroke is as wide as its pen: grow the eraser radius by half of it.
    return touches(line, false, sweep, r + s.width / 2);
  });
  if (!hitContours.length && !hitStrokes.length) return false;

  // Bounds of everything involved (shapes + eraser), with a margin.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (p: Pt, m: number): void => {
    x0 = Math.min(x0, p.x - m);
    x1 = Math.max(x1, p.x + m);
    y0 = Math.min(y0, p.y - m);
    y1 = Math.max(y1, p.y + m);
  };
  for (const c of hitContours) for (const p of flatten(c.nodes, true, 12)) grow(p, 2);
  for (const s of hitStrokes) for (const p of flatten(s.nodes, false, 12)) grow(p, s.width / 2 + 2);
  const k = Math.min(2, MAX_PX / Math.max(x1 - x0, y1 - y0));
  const w = Math.max(1, Math.ceil((x1 - x0) * k));
  const hgt = Math.max(1, Math.ceil((y1 - y0) * k));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  // font units (y up) -> bitmap px (y down)
  ctx.setTransform(k, 0, 0, -k, -x0 * k, y1 * k);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  const fill = new Path2D();
  for (const c of hitContours) appendPath(fill, c.nodes, true);
  ctx.fill(fill, 'nonzero');
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of hitStrokes) {
    const p = new Path2D();
    appendPath(p, s.nodes, false);
    ctx.lineWidth = s.width;
    ctx.stroke(p);
    if (s.nodes.length === 1) {
      const n = s.nodes[0] as Pt;
      ctx.beginPath();
      ctx.arc(n.x, n.y, s.width / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = width;
  ctx.beginPath();
  sweep.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (sweep.length === 1) ctx.lineTo((sweep[0] as Pt).x + 0.01, (sweep[0] as Pt).y);
  ctx.stroke();

  const data = ctx.getImageData(0, 0, w, hgt).data;
  const mask = new Uint8Array(w * hgt);
  for (let i = 0; i < mask.length; i++) mask[i] = (data[i * 4 + 3] ?? 0) > 127 ? 1 : 0;
  const result: Contour[] = vectorize(mask, w, hgt, {
    toFont: (p) => ({ x: x0 + p.x / k, y: y1 - p.y / k }),
    minArea: 6,
    errorPx: 0.7,
  });

  shapes.contours = [...shapes.contours.filter((c) => !hitContours.includes(c)), ...result];
  shapes.strokes = shapes.strokes.filter((s) => !hitStrokes.includes(s));
  return true;
}
