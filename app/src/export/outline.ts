// Turn a glyph's editable vectors into export outlines.
//
// Pipeline: exportShapes (visible drawing layers merged) → contours + monoline
// strokes expanded to outlines → closed node loops → cubic segments. TrueType
// then converts cubics to quadratics; CFF keeps cubics.
//
// Winding: the editor keeps ink counter-clockwise (CCW) and holes clockwise (CW).
// CFF/PostScript wants outer = CCW (same as the editor); TrueType wants outer = CW,
// so the TrueType path reverses every contour.

import { expandStroke, orient } from '../editor/outline.ts';
import { reverseNodes, segments, type Cubic } from '../editor/geometry.ts';
import type { Glyph, PathNode, Pt } from '../editor/types.ts';
import { exportShapes } from '../layers/model.ts';

/** Closed node loops of everything that is inked in the glyph (ink CCW, holes CW). */
export function glyphLoops(g: Pick<Glyph, 'layers'>): PathNode[][] {
  const shapes = exportShapes(g);
  const loops = shapes.contours.map((c) => c.nodes).filter((n) => n.length >= 2);
  for (const s of shapes.strokes) {
    const c = expandStroke(s);
    if (c && c.nodes.length >= 3) loops.push(orient(c.nodes, false));
  }
  return loops;
}

/** One closed contour as segments. A segment is a line when both handles sit on their nodes. */
export interface PathContour {
  start: Pt;
  /** Cubic segments, the last ends at `start`. */
  cubics: Cubic[];
}

export function toContours(loops: readonly PathNode[][], clockwise: boolean): PathContour[] {
  return loops.map((nodes) => {
    const ordered = clockwise ? reverseNodes(nodes) : nodes;
    const cubics = segments(ordered, true);
    return { start: { ...(cubics[0]?.[0] ?? { x: 0, y: 0 }) }, cubics };
  });
}

export const isLineSeg = (c: Cubic): boolean => c[0].x === c[1].x && c[0].y === c[1].y && c[2].x === c[3].x && c[2].y === c[3].y;

/**
 * Approximate a cubic by quadratic pieces within `tol` font units.
 *
 * A single quadratic replacing a cubic deviates by at most (√3/36)·|P3−3P2+3P1−P0|;
 * splitting the cubic into n equal-t pieces divides that bound by n³. We pick the
 * smallest n that meets the tolerance, then for each piece build the sub-cubic
 * (via the end tangents) and use the quadratic control point (3(Q1+Q2)−Q0−Q3)/4.
 * Returns control/end pairs; the start is the cubic's P0.
 */
export function cubicToQuads(c: Cubic, tol = 0.5): { c: Pt; p: Pt }[] {
  const [p0, p1, p2, p3] = c;
  const dx = p3.x - 3 * p2.x + 3 * p1.x - p0.x;
  const dy = p3.y - 3 * p2.y + 3 * p1.y - p0.y;
  const n = Math.max(1, Math.min(32, Math.ceil(Math.cbrt(((Math.sqrt(3) / 36) * Math.hypot(dx, dy)) / tol))));
  // Derivative of the cubic at t.
  const deriv = (t: number): Pt => {
    const m = 1 - t;
    return {
      x: 3 * (m * m * (p1.x - p0.x) + 2 * m * t * (p2.x - p1.x) + t * t * (p3.x - p2.x)),
      y: 3 * (m * m * (p1.y - p0.y) + 2 * m * t * (p2.y - p1.y) + t * t * (p3.y - p2.y)),
    };
  };
  const at = (t: number): Pt => {
    const m = 1 - t;
    const a = m * m * m;
    const b = 3 * m * m * t;
    const d = 3 * m * t * t;
    const e = t * t * t;
    return { x: a * p0.x + b * p1.x + d * p2.x + e * p3.x, y: a * p0.y + b * p1.y + d * p2.y + e * p3.y };
  };
  const out: { c: Pt; p: Pt }[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const t1 = (i + 1) / n;
    const q0 = at(t0);
    const q3 = i === n - 1 ? p3 : at(t1);
    const d0 = deriv(t0);
    const d1 = deriv(t1);
    const k = (t1 - t0) / 3;
    const q1 = { x: q0.x + k * d0.x, y: q0.y + k * d0.y };
    const q2 = { x: q3.x - k * d1.x, y: q3.y - k * d1.y };
    out.push({ c: { x: (3 * (q1.x + q2.x) - q0.x - q3.x) / 4, y: (3 * (q1.y + q2.y) - q0.y - q3.y) / 4 }, p: { ...q3 } });
  }
  return out;
}

export interface TtPoint {
  x: number;
  y: number;
  on: boolean;
}

/** A TrueType contour: integer points, on-curve flags, starting on-curve, no duplicates. */
export function toTrueTypePoints(contour: PathContour, tol = 0.5): TtPoint[] {
  const pts: TtPoint[] = [{ x: Math.round(contour.start.x), y: Math.round(contour.start.y), on: true }];
  for (const cubic of contour.cubics) {
    if (isLineSeg(cubic)) pts.push({ x: Math.round(cubic[3].x), y: Math.round(cubic[3].y), on: true });
    else {
      for (const q of cubicToQuads(cubic, tol)) {
        pts.push({ x: Math.round(q.c.x), y: Math.round(q.c.y), on: false });
        pts.push({ x: Math.round(q.p.x), y: Math.round(q.p.y), on: true });
      }
    }
  }
  // The last segment returns to the start: drop that duplicate on-curve point.
  const first = pts[0] as TtPoint;
  const last = pts[pts.length - 1] as TtPoint;
  if (pts.length > 1 && last.on && last.x === first.x && last.y === first.y) pts.pop();
  // Remove consecutive duplicate on-curve points left by rounding.
  const out: TtPoint[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (prev && prev.on && p.on && prev.x === p.x && prev.y === p.y) continue;
    out.push(p);
  }
  return out;
}

/** Glyph outline for TrueType: contours of integer points, clockwise outer. Degenerate contours are dropped. */
export function trueTypeContours(loops: readonly PathNode[][], tol = 0.5): TtPoint[][] {
  return toContours(loops, true)
    .map((c) => toTrueTypePoints(c, tol))
    .filter((c) => c.length >= 3);
}
