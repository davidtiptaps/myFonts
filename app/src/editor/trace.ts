// Bitmap trace (potrace-style, simplified):
//   1. Threshold the image into a 1-bit ink mask.
//   2. Walk the pixel-edge boundaries between ink and paper into closed loops
//      (each boundary edge keeps ink on the same side, so loops never cross).
//   3. Drop specks; find corners (turns over 55° measured across 3 pixels,
//      which ignores the pixel staircase); smooth each run between corners.
//   4. Curve-fit each run (straight runs become lines), map to font units.
//   5. Orient by nesting: a loop inside an odd number of others is a hole.

import { cubicsToNodes, fitCubics } from './fit.ts';
import { type Cubic, dot, flatten, normalize, pointInPolygon, signedArea, simplify, sub } from './geometry.ts';
import { orient } from './outline.ts';
import type { Contour, PathNode, Pt } from './types.ts';

/** 1 = ink. Ink is dark and opaque: transparent pixels count as paper. */
export function thresholdMask(data: Uint8ClampedArray, width: number, height: number, threshold: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4] ?? 255;
    const g = data[i * 4 + 1] ?? 255;
    const b = data[i * 4 + 2] ?? 255;
    const a = (data[i * 4 + 3] ?? 255) / 255;
    // Rec. 709 luma, composited over white.
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a + 255 * (1 - a);
    mask[i] = lum < threshold ? 1 : 0;
  }
  return mask;
}

/** Closed boundary loops in pixel-corner coordinates (y down). */
export function traceLoops(mask: Uint8Array, width: number, height: number): Pt[][] {
  const ink = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  // Directed edges with ink kept on one consistent side. Vertex key = y * (width+1) + x.
  const W = width + 1;
  const ex: number[] = [];
  const ey: number[] = [];
  const tx: number[] = [];
  const ty: number[] = [];
  const outgoing = new Map<number, number[]>();
  const addEdge = (x0: number, y0: number, x1: number, y1: number): void => {
    const id = ex.length;
    ex.push(x0);
    ey.push(y0);
    tx.push(x1);
    ty.push(y1);
    const key = y0 * W + x0;
    const list = outgoing.get(key);
    if (list) list.push(id);
    else outgoing.set(key, [id]);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink(x, y)) continue;
      if (!ink(x - 1, y)) addEdge(x, y, x, y + 1);
      if (!ink(x, y + 1)) addEdge(x, y + 1, x + 1, y + 1);
      if (!ink(x + 1, y)) addEdge(x + 1, y + 1, x + 1, y);
      if (!ink(x, y - 1)) addEdge(x + 1, y, x, y);
    }
  }
  const used = new Uint8Array(ex.length);
  const loops: Pt[][] = [];
  for (let start = 0; start < ex.length; start++) {
    if (used[start]) continue;
    const loop: Pt[] = [];
    let e = start;
    for (;;) {
      used[e] = 1;
      loop.push({ x: ex[e] as number, y: ey[e] as number });
      const vx = tx[e] as number;
      const vy = ty[e] as number;
      const dx = vx - (ex[e] as number);
      const dy = vy - (ey[e] as number);
      const candidates = (outgoing.get(vy * W + vx) ?? []).filter((c) => !used[c]);
      if (candidates.length === 0) break;
      // At a saddle (two diagonal ink pixels) both exits are free: always take
      // the same turn so the pixels are treated as touching, consistently.
      let next = candidates[0] as number;
      for (const c of candidates) {
        const cx = (tx[c] as number) - (ex[c] as number);
        const cy = (ty[c] as number) - (ey[c] as number);
        if (dx * cy - dy * cx > 0) next = c;
      }
      e = next;
    }
    loops.push(loop);
  }
  return loops;
}

export interface VectorizeOptions {
  /** Map a pixel-corner point (y down) into font units. Must be affine (scale + translate). */
  toFont: (p: Pt) => Pt;
  /** Curve-fit tolerance in pixels. */
  errorPx?: number;
  /** Ignore loops enclosing fewer pixels than this. */
  minArea?: number;
}

/** Points on each side used to measure the turn at a point (skips pixel stairs). */
const CORNER_SPAN = 3;
/** A turn sharper than this (measured over CORNER_SPAN) is kept as a corner. */
const CORNER_DEG = 55;

/** Turn angle at each loop point, measured between chords to the points CORNER_SPAN away. */
function turnAngles(loop: readonly Pt[], k: number): number[] {
  const n = loop.length;
  return loop.map((p, i) => {
    const a = loop[(i - k + n) % n] as Pt;
    const b = loop[(i + k) % n] as Pt;
    const v1 = normalize(sub(p, a));
    const v2 = normalize(sub(b, p));
    return Math.acos(Math.max(-1, Math.min(1, dot(v1, v2))));
  });
}

/** Corner indices: turns above CORNER_DEG that are the strongest within ±k. */
function findCorners(loop: readonly Pt[], k: number): number[] {
  const n = loop.length;
  const turns = turnAngles(loop, k);
  const limit = (CORNER_DEG * Math.PI) / 180;
  const order = turns.map((t, i) => [t, i] as const).filter(([t]) => t > limit).sort((x, y) => y[0] - x[0]);
  const taken = new Uint8Array(n);
  const corners: number[] = [];
  for (const [, i] of order) {
    if (taken[i]) continue;
    corners.push(i);
    for (let d = -k; d <= k; d++) taken[(i + d + n) % n] = 1;
  }
  return corners.sort((x, y) => x - y);
}

/** Three [¼ ½ ¼] passes over a run's interior; the end points stay put. */
function smoothRun(run: Pt[]): Pt[] {
  let pts = run;
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.map((p, i) => {
      if (i === 0 || i === pts.length - 1) return p;
      const a = pts[i - 1] as Pt;
      const b = pts[i + 1] as Pt;
      return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
    });
  }
  return pts;
}

/**
 * One pixel-boundary loop → Bezier nodes (pixel space). The loop is cut at
 * its corners; each run between corners is smoothed (removing the pixel
 * staircase) and curve-fitted, so curves come out smooth and corners sharp.
 */
function loopToNodes(loop: readonly Pt[], errorPx: number): PathNode[] {
  const n = loop.length;
  const k = Math.max(1, Math.min(CORNER_SPAN, Math.floor(n / 8)));
  const corners = findCorners(loop, k);
  const runs: Pt[][] = [];
  if (corners.length === 0) {
    // Smooth closed loop: smooth cyclically, then fit two halves.
    let pts = [...loop];
    for (let pass = 0; pass < 3; pass++) {
      pts = pts.map((p, i) => {
        const a = pts[(i - 1 + n) % n] as Pt;
        const b = pts[(i + 1) % n] as Pt;
        return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
      });
    }
    const half = Math.floor(n / 2);
    runs.push(pts.slice(0, half + 1), [...pts.slice(half), pts[0] as Pt]);
  } else {
    for (let c = 0; c < corners.length; c++) {
      const s = corners[c] as number;
      const e = corners[(c + 1) % corners.length] as number;
      const run: Pt[] = [];
      for (let i = s; ; i = (i + 1) % n) {
        run.push(loop[i] as Pt);
        if (i === e && run.length > 1) break;
      }
      runs.push(smoothRun(run));
    }
  }
  const cubics: Cubic[] = [];
  for (const run of runs) {
    // Collinear runs (straight edges) fit exactly as lines.
    const simple = simplify(run, errorPx * 0.5);
    if (simple.length === 2) cubics.push([simple[0] as Pt, simple[0] as Pt, simple[1] as Pt, simple[1] as Pt]);
    else cubics.push(...fitCubics(run, errorPx));
  }
  return cubicsToNodes(cubics, true);
}

/**
 * Sub-pixel contours of a grey-scale field (marching squares). Ink = value below `level`.
 * Crossings are linearly interpolated along cell edges, so antialiased strokes give smooth,
 * accurate outlines with no pixel staircase and no lost thin strokes. Coordinates are in
 * pixel-corner space (pixel (x,y) has its sample at x+0.5, y+0.5), y down.
 */
export function traceIso(field: ArrayLike<number>, width: number, height: number, level: number): Pt[][] {
  // Pad with one paper pixel so every contour closes.
  const W = width + 2;
  const H = height + 2;
  const f = new Float32Array(W * H).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) f[(y + 1) * W + x + 1] = field[y * width + x] as number;
  const pos = new Map<number, Pt>();
  const adj = new Map<number, number[]>();
  const cross = (x0: number, y0: number, horizontal: boolean): number => {
    const id = 2 * (y0 * W + x0) + (horizontal ? 0 : 1);
    if (!pos.has(id)) {
      const a = f[y0 * W + x0] as number;
      const b = f[horizontal ? y0 * W + x0 + 1 : (y0 + 1) * W + x0] as number;
      const t = a === b ? 0.5 : Math.max(0, Math.min(1, (level - a) / (b - a)));
      // Sample (i,j) sits at pixel centre (i - 0.5, j - 0.5) after removing the padding.
      pos.set(id, { x: x0 - 0.5 + (horizontal ? t : 0), y: y0 - 0.5 + (horizontal ? 0 : t) });
    }
    return id;
  };
  const link = (a: number, b: number): void => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const vtl = f[y * W + x] as number;
      const vtr = f[y * W + x + 1] as number;
      const vbl = f[(y + 1) * W + x] as number;
      const vbr = f[(y + 1) * W + x + 1] as number;
      const tl = vtl < level;
      const tr = vtr < level;
      const bl = vbl < level;
      const br = vbr < level;
      if (tl === tr && tr === bl && bl === br) continue;
      const edges: number[] = [];
      const top = (): number => cross(x, y, true);
      const bottom = (): number => cross(x, y + 1, true);
      const left = (): number => cross(x, y, false);
      const right = (): number => cross(x + 1, y, false);
      if (tl !== tr) edges.push(0);
      if (tr !== br) edges.push(1);
      if (bl !== br) edges.push(2);
      if (tl !== bl) edges.push(3);
      const id = (e: number): number => (e === 0 ? top() : e === 1 ? right() : e === 2 ? bottom() : left());
      if (edges.length === 2) link(id(edges[0] as number), id(edges[1] as number));
      else {
        // Saddle: the cell centre decides which way the ink connects.
        const centreInk = (vtl + vtr + vbl + vbr) / 4 < level;
        const pairs: [number, number][] =
          tl === centreInk
            ? tl
              ? [[0, 1], [2, 3]] // ink diagonal tl/br joined: cut the paper corners tr, bl
              : [[0, 3], [1, 2]] // paper diagonal tl/br joined: cut tl, br
            : tl
              ? [[0, 3], [1, 2]] // tl/br ink separate: cut tl, br
              : [[0, 1], [2, 3]]; // tr/bl ink separate: cut tr, bl
        for (const [a, b] of pairs) link(id(a), id(b));
      }
    }
  }
  const seen = new Set<number>();
  const loops: Pt[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: Pt[] = [];
    let prev = -1;
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(pos.get(cur) as Pt);
      const nb = adj.get(cur) as number[];
      const next = nb.find((n) => n !== prev && !seen.has(n)) ?? nb.find((n) => !seen.has(n));
      if (next === undefined) break;
      prev = cur;
      cur = next;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

export function vectorize(mask: Uint8Array, width: number, height: number, opts: VectorizeOptions): Contour[] {
  return vectorizeLoops(traceLoops(mask, width, height), opts);
}

/** Boundary loops (pixel-corner space) -> oriented, curve-fitted contours. */
export function vectorizeLoops(loops: Pt[][], opts: VectorizeOptions): Contour[] {
  const minArea = opts.minArea ?? 6;
  const errorPx = opts.errorPx ?? 0.6;
  const contours: Contour[] = [];
  const flats: Pt[][] = [];
  for (const loop of loops) {
    if (Math.abs(signedArea(loop)) < minArea) continue;
    const nodes = loopToNodes(loop, errorPx).map((nd) => {
      const p = opts.toFont({ x: nd.x, y: nd.y });
      const i = opts.toFont({ x: nd.ix, y: nd.iy });
      const o = opts.toFont({ x: nd.ox, y: nd.oy });
      return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y, smooth: nd.smooth };
    });
    if (nodes.length >= 2) {
      contours.push({ nodes });
      flats.push(flatten(nodes, true, 6));
    }
  }
  // Nesting depth decides ink vs. hole.
  return contours.map((c, i) => {
    const probe = flats[i]?.[0];
    let depth = 0;
    if (probe) flats.forEach((f, j) => {
      if (j !== i && pointInPolygon(probe, f)) depth++;
    });
    return { nodes: orient(c.nodes, depth % 2 === 1) };
  });
}
