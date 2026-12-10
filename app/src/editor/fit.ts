// Curve fitting: turn a dense polyline into a few cubic Beziers.
// Algorithm: Philip J. Schneider, "An Algorithm for Automatically Fitting
// Digitized Curves", Graphics Gems (1990).
//   1. Parameterize the points by cumulative chord length (u in 0..1).
//   2. With the end tangents fixed, solve a 2×2 least-squares system for the
//      two handle lengths (alpha1, alpha2).
//   3. If the worst point is within `error`, done. If it is close, refine the
//      parameters with Newton–Raphson and retry; otherwise split at the worst
//      point (tangent there = direction between its neighbours) and recurse.

import { add, type Cubic, cubicAt, dist, dot, normalize, scale, sub } from './geometry.ts';
import { node, type PathNode, type Pt } from './types.ts';

const MAX_ITERATIONS = 20;
/** Try Newton refinement before splitting when the first fit is within this many times the tolerance. */
const REFINE_FACTOR = 25;

export function fitCubics(points: readonly Pt[], error: number): Cubic[] {
  const pts = dedupe(points);
  if (pts.length < 2) return [];
  const last = pts.length - 1;
  const t1 = normalize(sub(pts[1] as Pt, pts[0] as Pt));
  const t2 = normalize(sub(pts[last - 1] as Pt, pts[last] as Pt));
  const out: Cubic[] = [];
  fitRange(pts, 0, last, t1, t2, error, out);
  return out;
}

function dedupe(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const prev = out.at(-1);
    if (!prev || dist(prev, p) > 1e-6) out.push(p);
  }
  return out;
}

function fitRange(pts: readonly Pt[], first: number, last: number, tHat1: Pt, tHat2: Pt, error: number, out: Cubic[]): void {
  const p0 = pts[first] as Pt;
  const p3 = pts[last] as Pt;
  if (last - first === 1) {
    // Two points: handles one third of the way along each tangent.
    const d = dist(p0, p3) / 3;
    out.push([p0, add(p0, scale(tHat1, d)), add(p3, scale(tHat2, d)), p3]);
    return;
  }
  let u = chordParams(pts, first, last);
  let bez = generate(pts, first, last, u, tHat1, tHat2);
  let [maxErr, split] = maxError(pts, first, last, bez, u);
  if (maxErr < error) {
    out.push(bez);
    return;
  }
  if (maxErr < error * REFINE_FACTOR) {
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      u = reparameterize(pts, first, u, bez);
      bez = generate(pts, first, last, u, tHat1, tHat2);
      [maxErr, split] = maxError(pts, first, last, bez, u);
      if (maxErr < error) {
        out.push(bez);
        return;
      }
    }
  }
  const center = normalize(sub(pts[split - 1] as Pt, pts[split + 1] as Pt));
  fitRange(pts, first, split, tHat1, center, error, out);
  fitRange(pts, split, last, scale(center, -1), tHat2, error, out);
}

function chordParams(pts: readonly Pt[], first: number, last: number): number[] {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push((u.at(-1) as number) + dist(pts[i] as Pt, pts[i - 1] as Pt));
  const total = u.at(-1) as number;
  return u.map((v) => v / total);
}

/** Least-squares handle lengths along fixed end tangents. */
function generate(pts: readonly Pt[], first: number, last: number, u: readonly number[], tHat1: Pt, tHat2: Pt): Cubic {
  const p0 = pts[first] as Pt;
  const p3 = pts[last] as Pt;
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i <= last - first; i++) {
    const t = u[i] as number;
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const b1 = 3 * mt * mt * t;
    const b2 = 3 * mt * t * t;
    const b3 = t * t * t;
    const a1 = scale(tHat1, b1);
    const a2 = scale(tHat2, b2);
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const tmp = sub(pts[first + i] as Pt, add(scale(p0, b0 + b1), scale(p3, b2 + b3)));
    x0 += dot(a1, tmp);
    x1 += dot(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let alphaL = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det;
  let alphaR = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det;
  const segLen = dist(p0, p3);
  // Degenerate, negative or runaway (handles far longer than the chord, which
  // shoot spikes) solution: fall back to the Wu/Barsky heuristic.
  if (alphaL < segLen * 1e-6 || alphaR < segLen * 1e-6 || alphaL > segLen * 1.5 || alphaR > segLen * 1.5) {
    alphaL = segLen / 3;
    alphaR = segLen / 3;
  }
  return [p0, add(p0, scale(tHat1, alphaL)), add(p3, scale(tHat2, alphaR)), p3];
}

function maxError(pts: readonly Pt[], first: number, last: number, bez: Cubic, u: readonly number[]): [number, number] {
  let max = 0;
  let split = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const d = dist(cubicAt(bez, u[i - first] as number), pts[i] as Pt);
    if (d > max) {
      max = d;
      split = i;
    }
  }
  return [max, split];
}

/** One Newton–Raphson step per point toward the parameter of its closest curve point. */
function reparameterize(pts: readonly Pt[], first: number, u: readonly number[], bez: Cubic): number[] {
  return u.map((t, i) => newton(bez, pts[first + i] as Pt, t));
}

function newton(c: Cubic, p: Pt, t: number): number {
  // Q(t) and its first two derivatives.
  const q = cubicAt(c, t);
  const d1: Pt[] = [0, 1, 2].map((i) => scale(sub(c[i + 1] as Pt, c[i] as Pt), 3));
  const d2: Pt[] = [0, 1].map((i) => scale(sub(d1[i + 1] as Pt, d1[i] as Pt), 2));
  const mt = 1 - t;
  const q1 = add(add(scale(d1[0] as Pt, mt * mt), scale(d1[1] as Pt, 2 * mt * t)), scale(d1[2] as Pt, t * t));
  const q2 = add(scale(d2[0] as Pt, mt), scale(d2[1] as Pt, t));
  const diff = sub(q, p);
  const num = dot(diff, q1);
  const den = dot(q1, q1) + dot(diff, q2);
  if (Math.abs(den) < 1e-12) return t;
  return Math.min(1, Math.max(0, t - num / den));
}

/**
 * Fit a polyline into path nodes. Points where the direction turns by more
 * than `cornerDeg` become corner nodes and each run between corners is fitted
 * separately, so sharp corners from tracing stay sharp.
 */
export function fitNodes(points: readonly Pt[], error: number, closed: boolean, cornerDeg = 180): PathNode[] {
  const pts = dedupe(points);
  if (closed && pts.length > 1 && dist(pts[0] as Pt, pts.at(-1) as Pt) < 1e-6) pts.pop();
  if (pts.length < 2) return [];
  const cornerCos = Math.cos((cornerDeg * Math.PI) / 180);
  const isCorner = (i: number): boolean => {
    const prev = pts[(i - 1 + pts.length) % pts.length] as Pt;
    const cur = pts[i] as Pt;
    const next = pts[(i + 1) % pts.length] as Pt;
    return dot(normalize(sub(cur, prev)), normalize(sub(next, cur))) < cornerCos;
  };
  const corners: number[] = [];
  for (let i = closed ? 0 : 1; i < (closed ? pts.length : pts.length - 1); i++) if (isCorner(i)) corners.push(i);

  // Build runs of point indices between breaks.
  const runs: Pt[][] = [];
  if (!closed) {
    const breaks = [0, ...corners, pts.length - 1];
    for (let k = 0; k < breaks.length - 1; k++) runs.push(pts.slice(breaks[k], (breaks[k + 1] as number) + 1));
  } else if (corners.length === 0) {
    // Smooth closed loop: split into two halves so each end has a defined tangent.
    const half = Math.floor(pts.length / 2);
    if (pts.length < 4) runs.push([...pts, pts[0] as Pt]);
    else runs.push(pts.slice(0, half + 1), [...pts.slice(half), pts[0] as Pt]);
  } else {
    for (let k = 0; k < corners.length; k++) {
      const s = corners[k] as number;
      const e = corners[(k + 1) % corners.length] as number;
      const run: Pt[] = [];
      for (let i = s; ; i = (i + 1) % pts.length) {
        run.push(pts[i] as Pt);
        if (i === e && run.length > 1) break;
      }
      runs.push(run);
    }
  }

  const cubics: Cubic[] = [];
  for (const run of runs) cubics.push(...(run.length === 2 ? [lineCubic(run[0] as Pt, run[1] as Pt)] : fitCubics(run, error)));
  return cubicsToNodes(cubics, closed);
}

function lineCubic(a: Pt, b: Pt): Cubic {
  return [a, a, b, b];
}

/** Join consecutive cubics into nodes; a node is smooth when its handles are collinear. */
export function cubicsToNodes(cubics: readonly Cubic[], closed: boolean): PathNode[] {
  const nodes: PathNode[] = [];
  for (const c of cubics) {
    const prev = nodes.at(-1);
    if (prev) {
      prev.ox = c[1].x;
      prev.oy = c[1].y;
    } else {
      const n = node(c[0].x, c[0].y);
      n.ox = c[1].x;
      n.oy = c[1].y;
      nodes.push(n);
    }
    const end = node(c[3].x, c[3].y);
    end.ix = c[2].x;
    end.iy = c[2].y;
    nodes.push(end);
  }
  if (closed && nodes.length > 1) {
    // The last cubic ends on the first node: move its in-handle there.
    const lastNode = nodes.pop() as PathNode;
    const firstNode = nodes[0] as PathNode;
    firstNode.ix = lastNode.ix;
    firstNode.iy = lastNode.iy;
  }
  for (const n of nodes) n.smooth = handlesCollinear(n);
  return nodes;
}

function handlesCollinear(n: PathNode): boolean {
  const a = { x: n.x - n.ix, y: n.y - n.iy };
  const b = { x: n.ox - n.x, y: n.oy - n.y };
  if (Math.hypot(a.x, a.y) < 1e-6 || Math.hypot(b.x, b.y) < 1e-6) return false;
  return dot(normalize(a), normalize(b)) > 0.995;
}
