// Glyph data model. All coordinates are font units: x right, y UP, baseline y = 0.
//
// A path is a list of on-curve nodes. Each node carries its incoming handle
// (ix, iy) and outgoing handle (ox, oy) in absolute coordinates; a handle equal
// to the node means "no handle". The segment from node A to node B is the cubic
//   P0 = A, P1 = A.out, P2 = B.in, P3 = B
// which is a straight line when both handles sit on their nodes. One uniform
// representation keeps the drawing math, editing and export simple.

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

export interface Glyph {
  projectId: string;
  char: string;
  advanceWidth: number;
  contours: Contour[];
  strokes: Stroke[];
  /** Set by the user ("Mark as Done"); a glyph with no shapes is always empty. */
  complete: boolean;
  updatedAt: number;
}

export function node(x: number, y: number, smooth = false): PathNode {
  return { x, y, ix: x, iy: y, ox: x, oy: y, smooth };
}

export function emptyGlyph(projectId: string, char: string, unitsPerEm: number): Glyph {
  return {
    projectId,
    char,
    // Space is narrower; everything else starts at a typical 60% of the em.
    advanceWidth: Math.round(unitsPerEm * (char === ' ' ? 0.25 : 0.6)),
    contours: [],
    strokes: [],
    complete: false,
    updatedAt: 0,
  };
}

export function hasShapes(g: Pick<Glyph, 'contours' | 'strokes'>): boolean {
  return g.contours.length > 0 || g.strokes.length > 0;
}

export function glyphStatus(g: Glyph | undefined): GlyphStatus {
  if (!g || !hasShapes(g)) return g?.char === ' ' && g.complete ? 'complete' : 'empty';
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
