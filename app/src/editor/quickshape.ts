// QuickShape math for the Monoline tool (Procreate-style "draw, then hold").
//
// A held stroke is replaced by one of three clean shapes between its end points A and B:
//   line   – straight segment,
//   arc    – a single smooth bow (one cubic Bezier) described by its signed "bend",
//   smooth – anything else (loops, S-curves): the usual smoothed centerline, with a strength.
// While the pen stays down, sliding changes the bend (line/arc) or the smoothing strength (smooth).
// Everything is in font units (y up).

import { node, type PathNode, type Pt } from './types.ts';

export type QuickKind = 'line' | 'arc' | 'smooth';

export interface QuickShape {
  kind: QuickKind;
  a: Pt;
  b: Pt;
  /** Signed sagitta: how far the middle of the curve sits from the chord, along `chordNormal`. */
  bend: number;
}

/** Bends smaller than this fraction of the chord length are snapped flat (a magnet toward "straight"). */
export const STRAIGHT_SNAP = 0.03;

/** Unit normal of the chord A→B (left of the direction of travel); zero vector for a degenerate chord. */
export function chordNormal(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len < 1e-9 ? { x: 0, y: 0 } : { x: -dy / len, y: dx / len };
}

/** Decide which shape a drawn path most resembles, and how far it bows. */
export function classifyStroke(pts: readonly Pt[]): QuickShape {
  const a = pts[0] ?? { x: 0, y: 0 };
  const b = pts[pts.length - 1] ?? a;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  let pathLen = 0;
  for (let i = 1; i < pts.length; i++) pathLen += Math.hypot((pts[i] as Pt).x - (pts[i - 1] as Pt).x, (pts[i] as Pt).y - (pts[i - 1] as Pt).y);
  // Closed or tiny: no meaningful chord, keep the path and just smooth it.
  if (chord < 1 || chord < pathLen * 0.25) return { kind: 'smooth', a, b, bend: 0 };

  const n = chordNormal(a, b);
  const ux = (b.x - a.x) / chord;
  const uy = (b.y - a.y) / chord;
  // Fit a parabola d(t) = 4·s·t·(1−t) to the signed distances from the chord (least squares for s).
  let num = 0;
  let den = 0;
  const ts: number[] = [];
  const ds: number[] = [];
  for (const p of pts) {
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * ux + (p.y - a.y) * uy) / chord));
    const d = (p.x - a.x) * n.x + (p.y - a.y) * n.y;
    const m = 4 * t * (1 - t);
    num += d * m;
    den += m * m;
    ts.push(t);
    ds.push(d);
  }
  const s = den > 1e-9 ? num / den : 0;
  let err = 0;
  for (let i = 0; i < ds.length; i++) {
    const t = ts[i] as number;
    const e = (ds[i] as number) - 4 * s * t * (1 - t);
    err += e * e;
  }
  const rms = Math.sqrt(err / Math.max(1, ds.length)) / chord;
  if (rms > 0.06) return { kind: 'smooth', a, b, bend: 0 };
  if (Math.abs(s) < chord * 0.04) return { kind: 'line', a, b, bend: 0 };
  return { kind: 'arc', a, b, bend: s };
}

/** New bend after the pointer slid from `from` to `to`: the curve's middle follows the pointer across the chord. */
export function slideBend(shape: QuickShape, from: Pt, to: Pt): number {
  const n = chordNormal(shape.a, shape.b);
  return shape.bend + (to.x - from.x) * n.x + (to.y - from.y) * n.y;
}

/** The two nodes of the snapped line/arc: one cubic whose handles sit at 1/3 and 2/3 of the chord. */
export function bowNodes(a: Pt, b: Pt, bend: number): PathNode[] {
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const flat = Math.abs(bend) < chord * STRAIGHT_SNAP;
  const h = flat ? 0 : bend / 0.75; // a symmetric cubic peaks at 0.75 of its handle offset
  const n = chordNormal(a, b);
  const na = node(a.x, a.y);
  const nb = node(b.x, b.y);
  if (h !== 0) {
    na.ox = a.x + (b.x - a.x) / 3 + n.x * h;
    na.oy = a.y + (b.y - a.y) / 3 + n.y * h;
    nb.ix = a.x + ((b.x - a.x) * 2) / 3 + n.x * h;
    nb.iy = a.y + ((b.y - a.y) * 2) / 3 + n.y * h;
  }
  return [na, nb];
}
