// Pencil annotation strokes drawn over the typing preview. Pure model + helpers.
//
// Points are normalised by the stage WIDTH (x/W, y/W), so a stroke keeps its place
// when the preview is re-laid out at another width (rotation, split view).

export interface InkPoint {
  x: number;
  y: number;
  /** Pressure 0..1 (0.5 for mouse/finger). */
  p: number;
}

export interface InkStroke {
  color: string;
  /** Base width as a fraction of the stage width. */
  width: number;
  points: InkPoint[];
}

/** True if any part of the stroke lies within `radius` (same normalised units) of (x, y). */
export function strokeHit(s: InkStroke, x: number, y: number, radius: number): boolean {
  const r = radius + s.width;
  const pts = s.points;
  if (pts.length === 1) {
    const a = pts[0] as InkPoint;
    return Math.hypot(a.x - x, a.y - y) <= r;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as InkPoint;
    const b = pts[i] as InkPoint;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
    if (Math.hypot(a.x + t * dx - x, a.y + t * dy - y) <= r) return true;
  }
  return false;
}

/** Draw strokes onto a context whose pixel width is `px` (normalised x/y are multiplied by it). */
export function drawInkStrokes(ctx: CanvasRenderingContext2D, strokes: readonly InkStroke[], px: number): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    const base = s.width * px;
    const pts = s.points;
    const first = pts[0];
    if (!first) continue;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(first.x * px, first.y * px, (base * (0.5 + first.p)) / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // Quadratic curves through segment midpoints give a smooth line; each piece
    // takes its own width from the pressure at its control point.
    let prev = { x: first.x * px, y: first.y * px };
    for (let i = 1; i < pts.length; i++) {
      const c = pts[i] as InkPoint;
      const n = pts[i + 1];
      const end = n ? { x: ((c.x + n.x) / 2) * px, y: ((c.y + n.y) / 2) * px } : { x: c.x * px, y: c.y * px };
      ctx.lineWidth = base * (0.5 + c.p);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.quadraticCurveTo(c.x * px, c.y * px, end.x, end.y);
      ctx.stroke();
      prev = end;
    }
  }
}
