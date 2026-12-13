// The editing surface: view transform, guides, ink, tool overlay, and input.
//
// View transform (font units → CSS px):  sx = x·scale + tx,  sy = −y·scale + ty
//
// Input rules (Pencil first):
//  • Once an Apple Pencil ("pen" pointer) has been seen, fingers never draw:
//    one finger pans, two fingers pinch-zoom. This is the palm rejection.
//  • While the Pencil is down, all touches are ignored.
//  • Without a Pencil, one finger (or the mouse) draws and two fingers zoom.
//  • Mouse wheel / trackpad zooms around the cursor.

import type { Project } from '../library/model.ts';
import { drawLayers } from './render.ts';
import type { Glyph, Pt } from './types.ts';

export interface ToolEvent {
  /** Font units. */
  p: Pt;
  /** CSS px within the canvas. */
  screen: Pt;
  /** 0..1; 0.5 for mouse and touch, which have no pressure. */
  pressure: number;
  /** Radians above the surface; π/2 = upright. */
  altitude: number;
  pointerType: string;
  /** Event time in ms (PointerEvent.timeStamp). */
  t: number;
}

export interface Tool {
  down(e: ToolEvent): void;
  /** `samples` are the coalesced events since the last move (smooth Pencil input). */
  /** `predicted` are the browser's guesses of where the pen goes next: for display only, never stored. */
  move(e: ToolEvent, samples: ToolEvent[], predicted?: ToolEvent[]): void;
  up(e: ToolEvent): void;
  cancel(): void;
  drawOverlay(ctx: CanvasRenderingContext2D, view: EditorView): void;
}

export interface Palette {
  ink: string;
}

/** Pencil tilt: use altitudeAngle where Safari provides it, else derive it from tiltX/tiltY. */
function altitudeOf(e: PointerEvent): number {
  const alt = (e as PointerEvent & { altitudeAngle?: number }).altitudeAngle;
  if (typeof alt === 'number') return alt;
  if (e.pointerType !== 'pen' || (e.tiltX === 0 && e.tiltY === 0)) return Math.PI / 2;
  const tx = Math.tan((e.tiltX * Math.PI) / 180);
  const ty = Math.tan((e.tiltY * Math.PI) / 180);
  return Math.atan(1 / Math.hypot(tx, ty));
}

/** Once a Pencil has touched any editor this session, fingers only navigate. */
let pencilSeen = false;

export class EditorView {
  readonly canvas: HTMLCanvasElement;
  scale = 0.5;
  tx = 0;
  ty = 0;
  tool: Tool | null = null;
  /** Decoded reference images by image id (filled by the editor page). */
  readonly images = new Map<string, CanvasImageSource>();
  glyph: Glyph;
  private penDown = false;
  private drawingPointer: number | null = null;
  private readonly touches = new Map<number, Pt>();
  private gesture: { scale: number; tx: number; ty: number; mid: Pt; dist: number } | null = null;
  private frame = 0;
  private readonly resize: ResizeObserver;

  constructor(
    host: HTMLElement,
    glyph: Glyph,
    private readonly project: Project,
  ) {
    this.glyph = glyph;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'editor-canvas';
    host.append(this.canvas);
    this.resize = new ResizeObserver(() => {
      this.sizeCanvas();
      this.fit();
    });
    this.resize.observe(host);
    this.installInput();
  }

  destroy(): void {
    this.resize.disconnect();
    cancelAnimationFrame(this.frame);
  }

  get pencilDetected(): boolean {
    return pencilSeen;
  }

  toScreen(p: Pt): Pt {
    return { x: p.x * this.scale + this.tx, y: -p.y * this.scale + this.ty };
  }

  toFont(s: Pt): Pt {
    return { x: (s.x - this.tx) / this.scale, y: -(s.y - this.ty) / this.scale };
  }

  /** Fit the em box (descender..ascender, 0..advance) with a margin. */
  fit(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const { ascender, descender, unitsPerEm } = this.project;
    const margin = unitsPerEm * 0.15;
    const boxW = Math.max(this.glyph.advanceWidth, unitsPerEm * 0.5) + margin * 2;
    const boxH = ascender - descender + margin * 2;
    this.scale = Math.min(w / boxW, h / boxH);
    this.tx = (w - this.glyph.advanceWidth * this.scale) / 2;
    this.ty = h / 2 + ((ascender + descender) / 2) * this.scale;
    this.requestDraw();
  }

  private sizeCanvas(): void {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  requestDraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  palette(): Palette {
    return { ink: getComputedStyle(this.canvas).color };
  }

  draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { ink } = this.palette();
    this.drawGuides(ctx, ink);
    // Ink in font units: scale with a y flip.
    ctx.save();
    ctx.setTransform(dpr * this.scale, 0, 0, -dpr * this.scale, dpr * this.tx, dpr * this.ty);
    drawLayers(ctx, this.glyph, ink, (id) => this.images.get(id));
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.tool?.drawOverlay(ctx, this);
  }

  /**
   * Em grid every 1/10 em, then the vertical metrics (labelled on the left)
   * and the advance-width box. Lines are snapped to half pixels so 1px lines
   * stay crisp.
   */
  private drawGuides(ctx: CanvasRenderingContext2D, ink: string): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const { unitsPerEm: upm, ascender, descender, capHeight, xHeight } = this.project;
    const adv = this.glyph.advanceWidth;
    const snap = (v: number): number => Math.round(v) + 0.5;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;

    // Grid: only drawn when cells are at least 8px apart.
    const stepUnits = upm / 10;
    if (stepUnits * this.scale >= 8) {
      ctx.globalAlpha = 0.06;
      ctx.beginPath();
      const top = this.toFont({ x: 0, y: 0 }).y;
      const bottom = this.toFont({ x: 0, y: h }).y;
      const left = this.toFont({ x: 0, y: 0 }).x;
      const right = this.toFont({ x: w, y: 0 }).x;
      for (let x = Math.ceil(left / stepUnits) * stepUnits; x <= right; x += stepUnits) {
        const sx = snap(this.toScreen({ x, y: 0 }).x);
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      for (let y = Math.ceil(bottom / stepUnits) * stepUnits; y <= top; y += stepUnits) {
        const sy = snap(this.toScreen({ x: 0, y }).y);
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();
    }

    const hLine = (y: number, alpha: number, label: string, dash: number[] = []): void => {
      const sy = snap(this.toScreen({ x: 0, y }).y);
      ctx.globalAlpha = alpha;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = Math.min(1, alpha + 0.25);
      ctx.fillStyle = ink;
      ctx.font = '11px -apple-system, system-ui, sans-serif';
      ctx.fillText(label, 8, sy - 4);
    };
    hLine(ascender, 0.25, 'Ascender', [4, 4]);
    hLine(capHeight, 0.3, 'Cap height');
    hLine(xHeight, 0.3, 'x-height');
    hLine(0, 0.55, 'Baseline');
    hLine(descender, 0.25, 'Descender', [4, 4]);

    // Advance box: left edge at x = 0, right edge at the advance width.
    ctx.globalAlpha = 0.35;
    for (const x of [0, adv]) {
      const sx = snap(this.toScreen({ x, y: 0 }).x);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private event(e: PointerEvent): ToolEvent {
    const r = this.canvas.getBoundingClientRect();
    const screen = { x: e.clientX - r.left, y: e.clientY - r.top };
    return {
      p: this.toFont(screen),
      screen,
      pressure: e.pointerType === 'pen' ? e.pressure : 0.5,
      altitude: altitudeOf(e),
      pointerType: e.pointerType,
      t: e.timeStamp,
    };
  }

  private installInput(): void {
    const c = this.canvas;
    const capture = (id: number): void => {
      try {
        c.setPointerCapture(id);
      } catch {
        // The pointer already ended; nothing to capture.
      }
    };
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'pen') {
        pencilSeen = true;
        this.penDown = true;
        // A pen landing cancels any touch gesture (palm resting on the screen).
        this.touches.clear();
        this.gesture = null;
      }
      if (e.pointerType === 'touch') {
        if (this.penDown) return;
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const fingersNavigate = pencilSeen || this.touches.size > 1;
        if (fingersNavigate) {
          if (this.drawingPointer !== null) {
            this.tool?.cancel();
            this.drawingPointer = null;
          }
          this.startGesture();
          capture(e.pointerId);
          return;
        }
      }
      if (e.button > 0) return;
      this.drawingPointer = e.pointerId;
      capture(e.pointerId);
      this.tool?.down(this.event(e));
      this.requestDraw();
    });
    c.addEventListener('pointermove', (e) => {
      if (this.touches.has(e.pointerId) && this.gesture) {
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.updateGesture();
        return;
      }
      if (e.pointerId !== this.drawingPointer) return;
      const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const samples = (coalesced.length ? coalesced : [e]).map((ce) => this.event(ce));
      const guessed = typeof e.getPredictedEvents === 'function' && e.pointerType === 'pen' ? e.getPredictedEvents().map((pe) => this.event(pe)) : [];
      this.tool?.move(this.event(e), samples, guessed);
      this.requestDraw();
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerType === 'pen') this.penDown = false;
      if (this.touches.delete(e.pointerId)) {
        if (this.touches.size > 0) this.startGesture();
        else this.gesture = null;
      }
      if (e.pointerId !== this.drawingPointer) return;
      this.drawingPointer = null;
      if (e.type === 'pointercancel') this.tool?.cancel();
      else this.tool?.up(this.event(e));
      this.requestDraw();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const at = { x: e.clientX - r.left, y: e.clientY - r.top };
        if (e.ctrlKey || e.metaKey || e.deltaMode !== 0 || Math.abs(e.deltaY) > 40) this.zoomAt(at, Math.exp(-e.deltaY * 0.01));
        else {
          this.tx -= e.deltaX;
          this.ty -= e.deltaY;
          this.requestDraw();
        }
      },
      { passive: false },
    );
  }

  /** Zoom by `factor` keeping the font point under screen point `at` fixed. */
  zoomAt(at: Pt, factor: number): void {
    const before = this.toFont(at);
    this.scale = Math.min(8, Math.max(0.05, this.scale * factor));
    this.tx = at.x - before.x * this.scale;
    this.ty = at.y + before.y * this.scale;
    this.requestDraw();
  }

  private midAndDist(): { mid: Pt; dist: number } {
    const pts = [...this.touches.values()];
    const a = pts[0] ?? { x: 0, y: 0 };
    const b = pts[1] ?? a;
    const r = this.canvas.getBoundingClientRect();
    return { mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  private startGesture(): void {
    const { mid, dist } = this.midAndDist();
    this.gesture = { scale: this.scale, tx: this.tx, ty: this.ty, mid, dist };
  }

  /**
   * Pan + pinch: the font point that was under the starting midpoint stays
   * under the current midpoint, and scale follows the finger distance ratio
   * (one finger: ratio 1, pure pan).
   */
  private updateGesture(): void {
    const g = this.gesture;
    if (!g) return;
    const { mid, dist } = this.midAndDist();
    const ratio = this.touches.size > 1 ? dist / g.dist : 1;
    const anchor = { x: (g.mid.x - g.tx) / g.scale, y: -(g.mid.y - g.ty) / g.scale };
    this.scale = Math.min(8, Math.max(0.05, g.scale * ratio));
    this.tx = mid.x - anchor.x * this.scale;
    this.ty = mid.y + anchor.y * this.scale;
    this.requestDraw();
  }
}
