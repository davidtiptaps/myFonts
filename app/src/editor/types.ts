// Glyph data model. All coordinates are font units: x right, y UP, baseline y = 0.
//
// A path is a list of on-curve nodes. Each node carries its incoming handle
// (ix, iy) and outgoing handle (ox, oy) in absolute coordinates; a handle equal
// to the node means "no handle". The segment from node A to node B is the cubic
//   P0 = A, P1 = A.out, P2 = B.in, P3 = B
// which is a straight line when both handles sit on their nodes. One uniform
// representation keeps the drawing math, editing and export simple.

import { newDrawingLayer, type Layer } from '../layers/model.ts';

export interface Pt {
  x: number;
  y: number;
}

export interface PathNode {
  x: number;
  y: number;
  ix: number;
  iy: number;
  ox: number;
  oy: number;
  /** Smooth nodes keep their two handles collinear while editing. */
  smooth: boolean;
}

/** A closed, filled outline (from the pen, freehand brush or trace tools). */
export interface Contour {
  nodes: PathNode[];
}

/**
 * A monoline stroke: an open centerline drawn at a constant width with round
 * caps and joins. It stays editable as a centerline and is expanded to a
 * filled outline (outline.ts expandStroke) for export.
 */
export interface Stroke {
  nodes: PathNode[];
  width: number;
}

export type GlyphStatus = 'empty' | 'progress' | 'complete';

/** The shapes of one drawing layer. */
export interface Shapes {
  contours: Contour[];
  strokes: Stroke[];
}

export interface Glyph {
  projectId: string;
  char: string;
  advanceWidth: number;
  /** Bottom to top. Drawing layers hold shapes; reference layers hold images (layers/model.ts). */
  layers: Layer[];
  /** The layer tools act on. */
  activeLayerId: string;
  /** Set by the user ("Mark as Done"); a glyph with no shapes is always empty. */
  complete: boolean;
  updatedAt: number;
}

export function node(x: number, y: number, smooth = false): PathNode {
  return { x, y, ix: x, iy: y, ox: x, oy: y, smooth };
}

export function emptyGlyph(projectId: string, char: string, unitsPerEm: number): Glyph {
  const layer = newDrawingLayer('Drawing 1');
  return {
    projectId,
    char,
    // Space is narrower; everything else starts at a typical 60% of the em.
    advanceWidth: Math.round(unitsPerEm * (char === ' ' ? 0.25 : 0.6)),
    layers: [layer],
    activeLayerId: layer.id,
    complete: false,
    updatedAt: 0,
  };
}

/** True when any drawing layer (shown or hidden) has a shape. */
export function hasShapes(g: Pick<Glyph, 'layers'>): boolean {
  return g.layers.some((l) => l.kind === 'drawing' && (l.contours.length > 0 || l.strokes.length > 0));
}

/** The space glyph has nothing to draw (only its advance width), so it always counts as done. */
export const isSpaceChar = (c: string | undefined): boolean => c === ' ' || c === '\u00a0';

export function glyphStatus(g: Glyph | undefined, char?: string): GlyphStatus {
  if (isSpaceChar(g?.char ?? char)) return 'complete';
  if (!g || !hasShapes(g)) return 'empty';
  return g.complete ? 'complete' : 'progress';
}

export function cloneNodes(nodes: readonly PathNode[]): PathNode[] {
  return nodes.map((n) => ({ ...n }));
}

export function translateNode(n: PathNode, dx: number, dy: number): void {
  n.x += dx;
  n.y += dy;
  n.ix += dx;
  n.iy += dy;
  n.ox += dx;
  n.oy += dy;
}

/** Rotate point (x, y) by angle `a` (radians, counter-clockwise, y up) about `c`. */
export function rotatePt(x: number, y: number, c: Pt, a: number): Pt {
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = x - c.x;
  const dy = y - c.y;
  return { x: c.x + cos * dx - sin * dy, y: c.y + sin * dx + cos * dy };
}

/** Set `n` to `orig` rotated by `a` about `c` (point and both handles). Using the untouched original keeps drags drift-free. */
export function rotateNodeFrom(n: PathNode, orig: PathNode, c: Pt, a: number): void {
  const p = rotatePt(orig.x, orig.y, c, a);
  const i = rotatePt(orig.ix, orig.iy, c, a);
  const o = rotatePt(orig.ox, orig.oy, c, a);
  n.x = p.x;
  n.y = p.y;
  n.ix = i.x;
  n.iy = i.y;
  n.ox = o.x;
  n.oy = o.y;
}
