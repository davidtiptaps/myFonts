// Turning pen input into outlines.
//
// Both the freehand brush and monoline strokes become filled outlines by
// offsetting a centerline: each centerline point gets a width w, the left
// side is p + n·w/2 and the right side p − n·w/2 (n = left normal). The
// outline is: left side forward → round end cap → right side backward →
// round start cap. At sharp turns the outer side gets a round join (an arc
// around the vertex) and the inner side a single averaged point. The polygon
// is then curve-fitted (fit.ts) into a few editable Bezier nodes.
//
// Convention: filled outlines run counter-clockwise (positive area, y up),
// holes clockwise. TrueType export reverses this (it wants clockwise outers).

import { fitNodes, fitCubics, cubicsToNodes } from './fit.ts';
import { dist, flatten, normalize, reverseNodes, signedArea, sub } from './geometry.ts';
import { node, type Contour, type PathNode, type Pt, type Stroke } from './types.ts';

/** A pointer sample in font units. pressure 0..1, altitude radians (π/2 = upright). */
export interface InputSample {
  x: number;
  y: number;
  pressure: number;
  altitude: number;
}

export interface WidthPt extends Pt {
  /** Full stroke width at this point. */
  w: number;
}

const JOIN_MIN_RAD = (15 * Math.PI) / 180;
const ARC_STEP = Math.PI / 10;

/**
 * Brush width for one sample. Pressure maps linearly from 30% (feather-light) to
 * 170% (full press) of the thickness setting, so a medium press (0.5, also what a
 * mouse or finger reports) gives exactly the thickness shown on the slider.
 * Tilt only widens the mark when the Pencil is laid well over (below ~40° from the
 * paper, like shading with the side of a pencil); normal writing angles don't change
 * the width, which used to make strokes wobble in thickness.
 */
export function brushWidth(base: number, pressure: number, altitude: number): number {
  const p = Math.min(1, Math.max(0, pressure));
  const pressureFactor = 0.3 + 1.4 * p;
  const deg = (altitude * 180) / Math.PI;
  const t = Math.min(1, Math.max(0, (40 - deg) / 30));
  return base * pressureFactor * (1 + 1.2 * t * t);
}

/**
 * Steady the raw samples: drop points closer than `minDist` (removes jitter
 * and duplicate coalesced events), then two passes of a [¼ ½ ¼] moving
 * average on position and width. End points are kept so strokes reach where
 * the Pencil touched.
 */
export function smoothSamples(raw: readonly WidthPt[], minDist: number, passes = 2): WidthPt[] {
  const pts: WidthPt[] = [];
  for (const s of raw) {
    const prev = pts.at(-1);
    if (!prev || dist(prev, s) >= minDist) pts.push({ ...s });
    else prev.w = Math.max(prev.w, s.w);
  }
  const lastRaw = raw.at(-1);
  if (lastRaw && pts.length > 1 && dist(pts.at(-1) as Pt, lastRaw) > 0) pts.push({ ...lastRaw });
  for (let k = 0; k < passes; k++) {
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1] as WidthPt;
      const b = pts[i] as WidthPt;
      const c = pts[i + 1] as WidthPt;
      pts[i] = { x: (a.x + 2 * b.x + c.x) / 4, y: (a.y + 2 * b.y + c.y) / 4, w: (a.w + 2 * b.w + c.w) / 4 };
    }
  }
  return pts;
}

const leftNormal = (d: Pt): Pt => ({ x: -d.y, y: d.x });
const angleOf = (v: Pt): number => Math.atan2(v.y, v.x);
const polar = (c: Pt, r: number, a: number): Pt => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });

/** Points on an arc around c from angle a0 sweeping by delta (signed). Excludes the start point. */
function arc(c: Pt, r: number, a0: number, delta: number): Pt[] {
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / ARC_STEP));
  const out: Pt[] = [];
  for (let i = 1; i <= steps; i++) out.push(polar(c, r, a0 + (delta * i) / steps));
  return out;
}

/** Wrap an angle difference into (−π, π]. */
function wrap(a: number): number {
  while (a <= -Math.PI) a += 2 * Math.PI;
  while (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** Closed outline polygon around a variable-width centerline (see header). */
export function outlinePolygon(center: readonly WidthPt[]): Pt[] {
  const pts = center.filter((p, i) => i === 0 || dist(p, center[i - 1] as Pt) > 1e-6);
  const first = pts[0];
  if (!first) return [];
  if (pts.length === 1) return arc(first, first.w / 2, 0, 2 * Math.PI).slice(0, -1);

  const dirs: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) dirs.push(normalize(sub(pts[i + 1] as Pt, pts[i] as Pt)));
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as WidthPt;
    const r = p.w / 2;
    const dPrev = dirs[Math.max(0, i - 1)] as Pt;
    const dNext = dirs[Math.min(dirs.length - 1, i)] as Pt;
    const nPrev = leftNormal(dPrev);
    const nNext = leftNormal(dNext);
    const turn = wrap(angleOf(dNext) - angleOf(dPrev));
    const avg = normalize({ x: nPrev.x + nNext.x, y: nPrev.y + nNext.y });
    const n = avg.x === 0 && avg.y === 0 ? nNext : avg;
    if (Math.abs(turn) < JOIN_MIN_RAD) {
      left.push({ x: p.x + n.x * r, y: p.y + n.y * r });
      right.push({ x: p.x - n.x * r, y: p.y - n.y * r });
    } else if (turn > 0) {
      // Left turn: left side is inside, right side gets the round join.
      left.push({ x: p.x + n.x * r, y: p.y + n.y * r });
      const a0 = angleOf(nPrev) + Math.PI;
      right.push(polar(p, r, a0), ...arc(p, r, a0, turn));
    } else {
      const a0 = angleOf(nPrev);
      left.push(polar(p, r, a0), ...arc(p, r, a0, turn));
      right.push({ x: p.x - n.x * r, y: p.y - n.y * r });
    }
  }
  const last = pts.at(-1) as WidthPt;
  const nEnd = leftNormal(dirs.at(-1) as Pt);
  const nStart = leftNormal(dirs[0] as Pt);
  // Caps sweep −π (clockwise) from the left side, around the tip, to the right side.
  const endCap = arc(last, last.w / 2, angleOf(nEnd), -Math.PI).slice(0, -1);
  const startCap = arc(first, first.w / 2, angleOf(nStart) + Math.PI, -Math.PI).slice(0, -1);
  return [...left, ...endCap, ...right.reverse(), ...startCap];
}

/** Fit a closed outline polygon into a counter-clockwise contour. */
export function polygonToContour(poly: readonly Pt[], error: number): Contour | null {
  if (poly.length < 3) return null;
  let nodes = fitNodes(poly, error, true, 70);
  if (nodes.length < 2) return null;
  if (signedArea(flatten(nodes, true, 8)) < 0) nodes = reverseNodes(nodes);
  return { nodes };
}

/** Freehand brush: samples (font units) → smoothed variable-width outline contour. */
export function freehandContour(samples: readonly InputSample[], baseWidth: number, error: number): Contour | null {
  const withWidth = samples.map((s) => ({ x: s.x, y: s.y, w: brushWidth(baseWidth, s.pressure, s.altitude) }));
  // The samples were already stabilised live (stabilize.ts); one light pass only evens out the spacing.
  const smooth = smoothSamples(withWidth, Math.max(1, baseWidth * 0.08), 1);
  return polygonToContour(outlinePolygon(smooth), error);
}

/** Monoline: samples → smoothed, curve-fitted open centerline. Width is constant. */
export function monolineStroke(samples: readonly Pt[], width: number, error: number, rounding = 1): Stroke | null {
  // `rounding` (0..2, 1 = original behaviour): scales the averaging passes (wobble removal), the point
  // spacing and the curve-fit tolerance. 0 keeps the hand-drawn line almost as is; 2 rounds it heavily.
  const r = Math.max(0, rounding);
  const smooth = smoothSamples(samples.map((s) => ({ ...s, w: width })), Math.max(1, width * 0.1 * r), Math.round(2 * r));
  error *= 0.4 + 0.6 * r;
  const first = smooth[0];
  if (!first) return null;
  if (smooth.length === 1) return { nodes: [node(first.x, first.y)], width };
  const nodes = cubicsToNodes(fitCubics(smooth, error), false);
  return nodes.length ? { nodes, width } : null;
}

/** Expand a monoline stroke into its filled outline (for export and hit-testing). */
export function expandStroke(stroke: Stroke, error = 2): Contour | null {
  const center = flatten(stroke.nodes, false, 24).map((p) => ({ ...p, w: stroke.width }));
  return polygonToContour(outlinePolygon(center), error);
}

/** Make a filled contour wind as a hole (clockwise) or as ink (counter-clockwise). */
export function orient(nodes: PathNode[], hole: boolean): PathNode[] {
  const ccw = signedArea(flatten(nodes, true, 8)) > 0;
  return ccw === hole ? reverseNodes(nodes) : nodes;
}
