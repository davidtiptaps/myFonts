// Vector math shared by the drawing tools, renderer, trace and export.

import type { PathNode, Pt } from './types.ts';

export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Pt, s: number): Pt => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const len = (a: Pt): number => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export function normalize(a: Pt): Pt {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}

export type Cubic = [Pt, Pt, Pt, Pt];

/** Point on a cubic Bezier at t (Bernstein form). */
export function cubicAt(c: Cubic, t: number): Pt {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const d = 3 * mt * t * t;
  const e = t * t * t;
  return { x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x, y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y };
}

/** The cubic for the segment from node a to node b (see types.ts). */
export function segment(a: PathNode, b: PathNode): Cubic {
  return [
    { x: a.x, y: a.y },
    { x: a.ox, y: a.oy },
    { x: b.ix, y: b.iy },
    { x: b.x, y: b.y },
  ];
}

export function segments(nodes: readonly PathNode[], closed: boolean): Cubic[] {
  const out: Cubic[] = [];
  const n = nodes.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = nodes[i];
    const b = nodes[(i + 1) % n];
    if (a && b) out.push(segment(a, b));
  }
  return out;
}

const isLine = (c: Cubic): boolean => c[0].x === c[1].x && c[0].y === c[1].y && c[2].x === c[3].x && c[2].y === c[3].y;

/**
 * Flatten a path to a polyline. Curves are sampled in `steps` equal t steps,
 * lines contribute just their end point. The first point is not repeated at
 * the end of a closed path.
 */
export function flatten(nodes: readonly PathNode[], closed: boolean, steps = 16): Pt[] {
  const first = nodes[0];
  if (!first) return [];
  const pts: Pt[] = [{ x: first.x, y: first.y }];
  for (const c of segments(nodes, closed)) {
    if (isLine(c)) pts.push(c[3]);
    else for (let i = 1; i <= steps; i++) pts.push(cubicAt(c, i / steps));
  }
  if (closed && pts.length > 1) pts.pop();
  return pts;
}

/** Shoelace signed area. Positive = counter-clockwise in y-up font space. */
export function signedArea(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Pt;
    const q = poly[(i + 1) % poly.length] as Pt;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Even-odd ray cast. */
export function pointInPolygon(pt: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt;
    const b = poly[j] as Pt;
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Reverse path direction: node order flips and each node's in/out handles swap. */
export function reverseNodes(nodes: readonly PathNode[]): PathNode[] {
  return [...nodes].reverse().map((n) => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy }));
}

/** Ramer–Douglas–Peucker: drop points closer than `tolerance` to the simplified line. */
export function simplify(points: readonly Pt[], tolerance: number): Pt[] {
  if (points.length < 3) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop() as [number, number];
    const a = points[s] as Pt;
    const b = points[e] as Pt;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distToSegment(points[i] as Pt, a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx > 0 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, add(a, scale(ab, t)));
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(points: Iterable<Pt>): Bounds | null {
  let b: Bounds | null = null;
  for (const p of points) {
    if (!b) b = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
    else {
      b.minX = Math.min(b.minX, p.x);
      b.minY = Math.min(b.minY, p.y);
      b.maxX = Math.max(b.maxX, p.x);
      b.maxY = Math.max(b.maxY, p.y);
    }
  }
  return b;
}
