// The canvas tools: Select (edit nodes/handles, move shapes, drag the
// advance width), Pen (Bezier), Brush (freehand) and Monoline. Bitmap trace
// is a sheet (trace-sheet.ts), not a canvas tool.

import type { Project } from '../library/model.ts';
import type { EditorView, Tool, ToolEvent } from './canvas.ts';
import { boundsOf, dist, distToSegment, flatten, pointInPolygon } from './geometry.ts';
import { eraseFrom } from './erase.ts';
import { freehandContour, monolineStroke, outlinePolygon, smoothSamples, brushWidth, type InputSample } from './outline.ts';
import type { DrawingLayer, ReferenceLayer } from '../layers/model.ts';
import { bowNodes, classifyStroke, slideBend, type QuickShape } from './quickshape.ts';
import { translateNode, type Glyph, type PathNode, type Pt, type Shapes, type Stroke } from './types.ts';

export interface Selection {
  kind: 'contour' | 'stroke';
  index: number;
}

/** What the tools need from the editor page. */
export interface EditorDoc {
  readonly glyph: Glyph;
  readonly project: Project;
  /** The active layer when it is a visible, unlocked drawing layer; tools draw here. */
  readonly shapes: DrawingLayer | null;
  /** The active layer when it is a visible, unlocked reference layer (Select moves/scales it). */
  readonly reference: ReferenceLayer | null;
  /** A drawing tool was used while the active layer can't take ink. */
  blocked(): void;
  /** Monoline rounding/smoothing strength: 0 = keep the drawn line, 1 = default, up to 2 = very smooth. */
  readonly rounding: number;
  /** Stroke width in font units for Brush and Monoline. */
  readonly width: number;
  /** Selected shapes of the active drawing layer. */
  selection: Selection[];
  /** Select tool shows and edits the nodes/handles of a single selected shape. */
  editPoints: boolean;
  /** Select tool drags the whole active layer (all its shapes, or the reference image) from anywhere. */
  moveLayer: boolean;
  /** Record an undo step, then apply the change, save and redraw. */
  commit(mutate: (g: Glyph) => void): void;
  /** Record an undo step before a drag that mutates the glyph live. */
  beginChange(): void;
  /** A live change happened (drag): redraw; `final` also saves. */
  changed(final: boolean): void;
  selectionChanged(): void;
}

/** Curve-fit tolerance: ~0.4 px on screen, never finer than 0.5 units. */
const fitError = (view: EditorView): number => Math.max(0.5, 0.4 / view.scale);
const HIT_PX = 14;

function nodesOf(g: Shapes, sel: Selection): PathNode[] | undefined {
  return sel.kind === 'contour' ? g.contours[sel.index]?.nodes : g.strokes[sel.index]?.nodes;
}

function strokePathStyle(ctx: CanvasRenderingContext2D, color: string, width: number, alpha = 1): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/** Draw a path given in font units as a screen-space polyline/curve. */
function tracePath(ctx: CanvasRenderingContext2D, view: EditorView, nodes: readonly PathNode[], closed: boolean): void {
  const first = nodes[0];
  if (!first) return;
  const s = (x: number, y: number): Pt => view.toScreen({ x, y });
  const f = s(first.x, first.y);
  ctx.moveTo(f.x, f.y);
  const n = nodes.length;
  for (let i = 1; i < (closed ? n + 1 : n); i++) {
    const a = nodes[i - 1] as PathNode;
    const b = nodes[i % n] as PathNode;
    const c1 = s(a.ox, a.oy);
    const c2 = s(b.ix, b.iy);
    const p = s(b.x, b.y);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y);
  }
  if (closed) ctx.closePath();
}

/** Nodes as squares (corner) or circles (smooth), handles as small dots on lines. */
function drawNodes(ctx: CanvasRenderingContext2D, view: EditorView, nodes: readonly PathNode[], ink: string, bg: string, active: number | null): void {
  strokePathStyle(ctx, ink, 1, 0.6);
  for (const n of nodes) {
    const p = view.toScreen(n);
    for (const [hx, hy] of [[n.ix, n.iy], [n.ox, n.oy]] as const) {
      if (hx === n.x && hy === n.y) continue;
      const hp = view.toScreen({ x: hx, y: hy });
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(hp.x, hp.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  nodes.forEach((n, i) => {
    const p = view.toScreen(n);
    ctx.beginPath();
    if (n.smooth) ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    else ctx.rect(p.x - 4.5, p.y - 4.5, 9, 9);
    ctx.fillStyle = i === active ? ink : bg;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
}

const bgColor = (view: EditorView): string => getComputedStyle(view.canvas).backgroundColor || '#fff';

// ------------------------------------------------------------------ Select

type DragTarget =
  | { type: 'node'; sel: Selection; index: number }
  | { type: 'handle'; sel: Selection; index: number; which: 'in' | 'out' }
  | { type: 'shape' }
  | { type: 'layer' }
  | { type: 'marquee'; from: Pt; to: Pt }
  | { type: 'advance' }
  | { type: 'refMove' }
  | { type: 'refScale'; anchor: Pt };

/** Corners of a reference image (font units), counter-clockwise from bottom-left. */
const refCorners = (r: ReferenceLayer): Pt[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.width, y: r.y },
  { x: r.x + r.width, y: r.y + r.height },
  { x: r.x, y: r.y + r.height },
];

const same = (a: Selection, b: Selection): boolean => a.kind === b.kind && a.index === b.index;

/** Bounds of a shape in font units (strokes include half their width). */
function shapeBounds(g: Shapes, s: Selection): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (s.kind === 'contour') return boundsOf(flatten(g.contours[s.index]?.nodes ?? [], true, 8));
  const st = g.strokes[s.index];
  if (!st) return null;
  const b = boundsOf(flatten(st.nodes, false, 8));
  const m = st.width / 2;
  return b && { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
}

/**
 * Select tool.
 *  • Drag a shape to move it (all selected shapes move together); tap to select.
 *  • Drag on empty space to draw a selection box around several shapes.
 *  • "Edit Points" (a toolbar toggle) shows the nodes and handles of a single
 *    selected shape. Points are only grabbed in that mode, so dragging a shape
 *    never grabs one of its many curve points by accident.
 */
export class SelectTool implements Tool {
  private drag: DragTarget | null = null;
  private last: Pt = { x: 0, y: 0 };
  private moved = false;
  private view: EditorView | null = null;

  constructor(private readonly doc: EditorDoc) {}

  bind(view: EditorView): this {
    this.view = view;
    return this;
  }

  private shapeAt(p: Pt, view: EditorView): Selection | null {
    const g = this.doc.shapes;
    if (!g) return null;
    for (let i = g.strokes.length - 1; i >= 0; i--) {
      const s = g.strokes[i];
      if (!s) continue;
      const line = flatten(s.nodes, false, 12);
      const tol = s.width / 2 + HIT_PX / view.scale;
      const hitLine = line.length === 1 ? dist(line[0] as Pt, p) <= tol : line.some((q, k) => k > 0 && distToSegment(p, line[k - 1] as Pt, q) <= tol);
      if (hitLine) return { kind: 'stroke', index: i };
    }
    for (let i = g.contours.length - 1; i >= 0; i--) {
      const c = g.contours[i];
      if (c && pointInPolygon(p, flatten(c.nodes, true, 10))) return { kind: 'contour', index: i };
    }
    return null;
  }

  private hit(e: ToolEvent, view: EditorView): DragTarget | null {
    const near = (p: Pt): boolean => dist(view.toScreen(p), e.screen) <= HIT_PX;
    // Move Layer mode: any drag moves the whole active layer.
    if (this.doc.moveLayer) {
      if (this.doc.shapes || this.doc.reference) return { type: 'layer' };
      this.doc.blocked();
      return null;
    }
    // 0. An unlocked reference image: corners scale it (about the opposite corner), inside moves it.
    const ref = this.doc.reference;
    if (ref) {
      const corners = refCorners(ref);
      for (let i = 0; i < 4; i++) if (near(corners[i] as Pt)) return { type: 'refScale', anchor: corners[(i + 2) % 4] as Pt };
      if (e.p.x >= ref.x && e.p.x <= ref.x + ref.width && e.p.y >= ref.y && e.p.y <= ref.y + ref.height) return { type: 'refMove' };
    }
    const advanceHit = Math.abs(view.toScreen({ x: this.doc.glyph.advanceWidth, y: 0 }).x - e.screen.x) <= HIT_PX;
    const g = this.doc.shapes;
    if (!g) return advanceHit ? { type: 'advance' } : null;
    const sel = this.doc.selection;
    // 1. Handles and nodes, only in Edit Points mode with exactly one shape selected.
    const only = sel.length === 1 ? sel[0] : undefined;
    if (this.doc.editPoints && only) {
      const nodes = nodesOf(g, only) ?? [];
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i] as PathNode;
        if ((n.ox !== n.x || n.oy !== n.y) && near({ x: n.ox, y: n.oy })) return { type: 'handle', sel: only, index: i, which: 'out' };
        if ((n.ix !== n.x || n.iy !== n.y) && near({ x: n.ix, y: n.iy })) return { type: 'handle', sel: only, index: i, which: 'in' };
      }
      for (let i = 0; i < nodes.length; i++) if (near(nodes[i] as PathNode)) return { type: 'node', sel: only, index: i };
    }
    // 2. A shape under the finger.
    const under = this.shapeAt(e.p, view);
    if (under) {
      if (!sel.some((s) => same(s, under))) {
        this.doc.selection = [under];
        this.doc.selectionChanged();
      }
      return { type: 'shape' };
    }
    // 3. The advance-width line.
    if (advanceHit) return { type: 'advance' };
    // 4. Empty space: a selection box.
    return { type: 'marquee', from: e.p, to: e.p };
  }

  down(e: ToolEvent): void {
    const view = this.view;
    if (!view) return;
    this.drag = this.hit(e, view);
    this.last = e.p;
    this.moved = false;
    if (this.drag?.type === 'marquee' && this.doc.selection.length) {
      this.doc.selection = [];
      this.doc.selectionChanged();
    }
  }

  move(e: ToolEvent): void {
    const d = this.drag;
    if (!d) return;
    if (d.type === 'marquee') {
      d.to = e.p;
      this.moved = true;
      return;
    }
    const dx = e.p.x - this.last.x;
    const dy = e.p.y - this.last.y;
    if (!this.moved) {
      if (Math.hypot(dx, dy) * (this.view?.scale ?? 1) < 3) return;
      this.moved = true;
      this.doc.beginChange();
    }
    this.last = e.p;
    const g = this.doc.shapes;
    const ref = this.doc.reference;
    if (d.type === 'advance') {
      this.doc.glyph.advanceWidth = Math.max(0, Math.round(e.p.x));
    } else if (d.type === 'layer') {
      if (ref) {
        ref.x += dx;
        ref.y += dy;
      } else if (g) {
        for (const c of g.contours) for (const n of c.nodes) translateNode(n, dx, dy);
        for (const s of g.strokes) for (const n of s.nodes) translateNode(n, dx, dy);
      }
    } else if (d.type === 'refMove' || d.type === 'refScale') {
      if (!ref) return;
      if (d.type === 'refMove') {
        ref.x += dx;
        ref.y += dy;
      } else {
        // Uniform scale about the opposite corner: the larger of the two axis ratios wins.
        const aspect = ref.width / ref.height;
        const h = Math.max(10, Math.abs(e.p.y - d.anchor.y), Math.abs(e.p.x - d.anchor.x) / aspect);
        const w = h * aspect;
        ref.x = e.p.x < d.anchor.x ? d.anchor.x - w : d.anchor.x;
        ref.y = e.p.y < d.anchor.y ? d.anchor.y - h : d.anchor.y;
        ref.width = w;
        ref.height = h;
      }
    } else if (!g) {
      return;
    } else if (d.type === 'shape') {
      for (const s of this.doc.selection) for (const n of nodesOf(g, s) ?? []) translateNode(n, dx, dy);
    } else {
      const n = nodesOf(g, d.sel)?.[d.index];
      if (!n) return;
      if (d.type === 'node') translateNode(n, dx, dy);
      else moveHandle(n, d.which, e.p);
    }
    this.doc.changed(false);
  }

  up(): void {
    const d = this.drag;
    this.drag = null;
    if (d?.type === 'marquee') {
      const g = this.doc.shapes;
      const view = this.view;
      if (!g || !view) return;
      const tiny = Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y) * view.scale < 6;
      if (tiny) return;
      const [x0, x1] = [Math.min(d.from.x, d.to.x), Math.max(d.from.x, d.to.x)];
      const [y0, y1] = [Math.min(d.from.y, d.to.y), Math.max(d.from.y, d.to.y)];
      const picked: Selection[] = [];
      const consider = (s: Selection): void => {
        const b = shapeBounds(g, s);
        if (b && b.maxX >= x0 && b.minX <= x1 && b.maxY >= y0 && b.minY <= y1) picked.push(s);
      };
      g.contours.forEach((_, index) => consider({ kind: 'contour', index }));
      g.strokes.forEach((_, index) => consider({ kind: 'stroke', index }));
      this.doc.selection = picked;
      this.doc.selectionChanged();
      return;
    }
    if (this.moved) {
      const g = this.doc.shapes;
      // Round to whole font units, as fonts store integers.
      if (g) for (const list of [...g.contours.map((c) => c.nodes), ...g.strokes.map((s) => s.nodes)]) for (const n of list) roundNode(n);
      const ref = this.doc.reference;
      if (ref) {
        ref.x = Math.round(ref.x);
        ref.y = Math.round(ref.y);
        ref.width = Math.round(ref.width);
        ref.height = Math.round(ref.height);
      }
      this.doc.changed(true);
    }
  }

  cancel(): void {
    this.up();
  }

  drawOverlay(ctx: CanvasRenderingContext2D, view: EditorView): void {
    const ref = this.doc.reference;
    if (ref) {
      // Frame and corner handles of the movable reference image.
      const pts = refCorners(ref).map((p) => view.toScreen(p));
      strokePathStyle(ctx, view.palette().ink, 1);
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of pts) {
        ctx.fillStyle = bgColor(view);
        ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
        ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
      }
    }
    const shapes = this.doc.shapes;
    const ink = view.palette().ink;
    if (shapes) {
      for (const sel of this.doc.selection) {
        const nodes = nodesOf(shapes, sel);
        if (!nodes) continue;
        // Outline of the selected shape (for strokes: the centerline).
        strokePathStyle(ctx, bgColor(view), 3, 0.9);
        ctx.beginPath();
        tracePath(ctx, view, nodes, sel.kind === 'contour');
        ctx.stroke();
        strokePathStyle(ctx, ink, 1);
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        tracePath(ctx, view, nodes, sel.kind === 'contour');
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const only = this.doc.selection.length === 1 ? this.doc.selection[0] : undefined;
      const nodes = only && this.doc.editPoints ? nodesOf(shapes, only) : undefined;
      if (nodes) drawNodes(ctx, view, nodes, ink, bgColor(view), this.drag?.type === 'node' ? this.drag.index : null);
    }
    const d = this.drag;
    if (d?.type === 'marquee') {
      const a = view.toScreen(d.from);
      const b = view.toScreen(d.to);
      strokePathStyle(ctx, ink, 1, 0.8);
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.06;
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.globalAlpha = 1;
    }
  }
}


/** Move one handle; on a smooth node the opposite handle turns to stay collinear (keeping its length). */
function moveHandle(n: PathNode, which: 'in' | 'out', p: Pt): void {
  if (which === 'out') {
    n.ox = p.x;
    n.oy = p.y;
  } else {
    n.ix = p.x;
    n.iy = p.y;
  }
  if (!n.smooth) return;
  const [mx, my] = which === 'out' ? [n.ox, n.oy] : [n.ix, n.iy];
  const [ox, oy] = which === 'out' ? [n.ix, n.iy] : [n.ox, n.oy];
  const otherLen = Math.hypot(ox - n.x, oy - n.y);
  const d = Math.hypot(mx - n.x, my - n.y);
  if (d < 1e-6 || otherLen < 1e-6) return;
  const nx = n.x - ((mx - n.x) / d) * otherLen;
  const ny = n.y - ((my - n.y) / d) * otherLen;
  if (which === 'out') {
    n.ix = nx;
    n.iy = ny;
  } else {
    n.ox = nx;
    n.oy = ny;
  }
}

function roundNode(n: PathNode): void {
  n.x = Math.round(n.x);
  n.y = Math.round(n.y);
  n.ix = Math.round(n.ix);
  n.iy = Math.round(n.iy);
  n.ox = Math.round(n.ox);
  n.oy = Math.round(n.oy);
}

// ------------------------------------------------------------------ Brush & Monoline

/** Freehand brush: pressure/tilt-sensitive, smoothed and curve-fitted on lift. */
export class BrushTool implements Tool {
  private samples: InputSample[] = [];
  private view: EditorView | null = null;

  constructor(private readonly doc: EditorDoc) {}

  bind(view: EditorView): this {
    this.view = view;
    return this;
  }

  down(e: ToolEvent): void {
    if (!this.doc.shapes) {
      this.doc.blocked();
      this.samples = [];
      return;
    }
    this.samples = [{ ...e.p, pressure: e.pressure, altitude: e.altitude }];
  }

  move(_e: ToolEvent, samples: ToolEvent[]): void {
    if (!this.samples.length) return;
    for (const s of samples) this.samples.push({ ...s.p, pressure: s.pressure, altitude: s.altitude });
  }

  up(e: ToolEvent): void {
    if (!this.samples.length) return;
    this.samples.push({ ...e.p, pressure: this.samples.at(-1)?.pressure ?? e.pressure, altitude: e.altitude });
    const view = this.view;
    const samples = this.samples;
    this.samples = [];
    if (!view) return;
    const contour = freehandContour(samples, this.doc.width, fitError(view));
    const g = this.doc.shapes;
    if (contour && g) this.doc.commit(() => g.contours.push(contour));
  }

  cancel(): void {
    this.samples = [];
  }

  /** Live preview: the raw offset outline (cheap), replaced by the fitted contour on lift. */
  drawOverlay(ctx: CanvasRenderingContext2D, view: EditorView): void {
    if (!this.samples.length) return;
    const w = this.doc.width;
    const poly = outlinePolygon(smoothSamples(this.samples.map((s) => ({ x: s.x, y: s.y, w: brushWidth(w, s.pressure, s.altitude) })), w * 0.08));
    ctx.fillStyle = view.palette().ink;
    ctx.beginPath();
    poly.forEach((p, i) => {
      const s = view.toScreen(p);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    ctx.fill('nonzero');
  }
}

/** Hold still this long at the end of a stroke to snap it (like Procreate's QuickShape). */
const HOLD_MS = 450;
/** Pointer drift (screen px) that still counts as holding still; Pencil jitter is a pixel or two. */
const HOLD_SLOP = 6;
/** Smooth-kind snap: this many screen px of vertical sliding sweep the smoothing strength over 0..2. */
const SMOOTH_SLIDE_PX = 220;

/**
 * Monoline: constant-width stroke kept as an editable centerline.
 * QuickShape: pause at the end of a stroke and it snaps to a clean line, arc or smoothed path.
 * While still holding, slide to bend it (or, for a path, to change how smooth it is); lift to keep it.
 */
export class MonolineTool implements Tool {
  private points: Pt[] = [];
  private view: EditorView | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private holdAnchor: Pt | null = null;
  private snapped: QuickShape | null = null;
  /** Pointer (font units) and bend/smoothing at the moment of snapping; sliding is measured from here. */
  private slideFrom: Pt | null = null;
  private slideScreenY = 0;
  private slideRounding = 1;
  private bend = 0;

  constructor(private readonly doc: EditorDoc) {}

  bind(view: EditorView): this {
    this.view = view;
    return this;
  }

  down(e: ToolEvent): void {
    this.reset();
    if (!this.doc.shapes) {
      this.doc.blocked();
      return;
    }
    this.points = [e.p];
    this.arm(e.screen);
  }

  move(e: ToolEvent, samples: ToolEvent[]): void {
    if (!this.points.length) return;
    const snap = this.snapped;
    if (snap && this.slideFrom) {
      if (snap.kind === 'smooth') {
        this.slideRounding = Math.min(2, Math.max(0, this.doc.rounding + (this.slideScreenY - e.screen.y) / SMOOTH_SLIDE_PX * 2));
      } else {
        this.bend = slideBend(snap, this.slideFrom, e.p);
      }
      return;
    }
    for (const s of samples) this.points.push(s.p);
    const anchor = this.holdAnchor;
    // Moved away from where the hold started: restart the wait from here.
    if (!anchor || Math.hypot(e.screen.x - anchor.x, e.screen.y - anchor.y) > HOLD_SLOP) this.arm(e.screen);
  }

  up(e: ToolEvent): void {
    if (!this.points.length) return;
    const view = this.view;
    const snap = this.snapped;
    const pts = this.points;
    const rounding = this.slideRounding;
    const bend = this.bend;
    this.reset();
    if (!view) return;
    let stroke: Stroke | null;
    if (snap && snap.kind !== 'smooth') {
      stroke = { nodes: bowNodes(snap.a, snap.b, bend), width: this.doc.width };
    } else {
      if (!snap) pts.push(e.p);
      stroke = monolineStroke(pts, this.doc.width, fitError(view) * 1.5, snap ? rounding : this.doc.rounding);
    }
    if (stroke) {
      for (const n of stroke.nodes) roundNode(n);
      const g = this.doc.shapes;
      if (g) {
        const s = stroke;
        this.doc.commit(() => g.strokes.push(s));
      }
    }
  }

  cancel(): void {
    this.reset();
  }

  private reset(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.holdAnchor = null;
    this.snapped = null;
    this.slideFrom = null;
    this.points = [];
  }

  private arm(screen: Pt): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdAnchor = screen;
    this.holdTimer = setTimeout(() => this.snap(), HOLD_MS);
  }

  /** The hold elapsed: replace the drawn path by its clean shape. */
  private snap(): void {
    this.holdTimer = null;
    if (this.snapped || this.points.length < 2 || !this.view) return;
    const shape = classifyStroke(this.points);
    this.snapped = shape;
    this.bend = shape.bend;
    this.slideRounding = this.doc.rounding;
    this.slideFrom = this.points[this.points.length - 1] ?? shape.b;
    this.slideScreenY = this.holdAnchor?.y ?? 0;
    this.view.requestDraw();
  }

  /** Path to draw for the current state: the raw trail, or the snapped shape. */
  drawOverlay(ctx: CanvasRenderingContext2D, view: EditorView): void {
    if (!this.points.length) return;
    strokePathStyle(ctx, view.palette().ink, this.doc.width * view.scale);
    ctx.beginPath();
    const snap = this.snapped;
    if (snap && snap.kind !== 'smooth') {
      tracePath(ctx, view, bowNodes(snap.a, snap.b, this.bend), false);
    } else if (snap) {
      const s = monolineStroke(this.points, this.doc.width, fitError(view) * 1.5, this.slideRounding);
      if (s) tracePath(ctx, view, s.nodes, false);
    } else {
      this.points.forEach((p, i) => {
        const s = view.toScreen(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      if (this.points.length === 1) {
        const s = view.toScreen(this.points[0] as Pt);
        ctx.lineTo(s.x + 0.01, s.y);
      }
    }
    ctx.stroke();
  }
}

// ------------------------------------------------------------------ Eraser

/** Eraser: drag over ink to rub it out; the tip is as wide as the current stroke width. */
export class EraserTool implements Tool {
  private points: Pt[] = [];

  constructor(private readonly doc: EditorDoc) {}

  down(e: ToolEvent): void {
    if (!this.doc.shapes) {
      this.doc.blocked();
      this.points = [];
      return;
    }
    this.points = [e.p];
  }

  move(_e: ToolEvent, samples: ToolEvent[]): void {
    if (!this.points.length) return;
    for (const s of samples) this.points.push(s.p);
  }

  up(e: ToolEvent): void {
    if (!this.points.length) return;
    this.points.push(e.p);
    const pts = this.points;
    this.points = [];
    const g = this.doc.shapes;
    if (!g) return;
    // Cheap pre-check outside the undo step so an erase over empty space isn't recorded.
    const probe: Shapes = { contours: [...g.contours], strokes: [...g.strokes] };
    if (!eraseFrom(probe, pts, this.doc.width)) return;
    this.doc.commit(() => {
      g.contours = probe.contours;
      g.strokes = probe.strokes;
    });
  }

  cancel(): void {
    this.points = [];
  }

  drawOverlay(ctx: CanvasRenderingContext2D, view: EditorView): void {
    if (!this.points.length) return;
    strokePathStyle(ctx, view.palette().ink, this.doc.width * view.scale, 0.25);
    ctx.beginPath();
    this.points.forEach((p, i) => {
      const s = view.toScreen(p);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    if (this.points.length === 1) {
      const s = view.toScreen(this.points[0] as Pt);
      ctx.lineTo(s.x + 0.01, s.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
