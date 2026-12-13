// Font card thumbnail: "Aa" drawn with the font's own A and a glyphs.
//
// Glyph shapes are cached per project and invalidated by `updatedAt` (putGlyph bumps
// it on every save), so repainting a card never touches IndexedDB twice for the same
// state. A missing glyph is simply left out; with neither drawn, the caller keeps its
// text placeholder.

import { drawInk } from '../editor/render.ts';
import { hasShapes, type Shapes } from '../editor/types.ts';
import { exportShapes } from '../layers/model.ts';
import { getGlyph } from '../storage/glyphs.ts';
import type { Project } from './model.ts';

interface Piece {
  shapes: Shapes;
  advance: number;
}
interface Entry {
  updatedAt: number;
  pieces: Piece[];
}

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Piece[]>>();

async function load(p: Project): Promise<Piece[]> {
  const hit = cache.get(p.id);
  if (hit && hit.updatedAt === p.updatedAt) return hit.pieces;
  const key = `${p.id}:${p.updatedAt}`;
  const running = inflight.get(key);
  if (running) return running;
  const job = (async () => {
    const pieces: Piece[] = [];
    for (const ch of ['A', 'a']) {
      const g = await getGlyph(p.id, ch);
      if (g && hasShapes(g)) pieces.push({ shapes: exportShapes(g), advance: g.advanceWidth });
    }
    cache.set(p.id, { updatedAt: p.updatedAt, pieces });
    inflight.delete(key);
    return pieces;
  })();
  inflight.set(key, job);
  return job;
}

/** Paint the pieces left to right, fitted into w x h CSS px. */
function paint(canvas: HTMLCanvasElement, p: Project, pieces: readonly Piece[]): void {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 160;
  const h = canvas.clientHeight || 100;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const em = p.ascender - p.descender;
  const total = pieces.reduce((s, x) => s + x.advance, 0);
  // Fit the line (ascender..descender tall) into 70% of the height and 80% of the width.
  const k = Math.min((w * 0.8) / Math.max(total, 1), (h * 0.7) / em);
  const baseline = (h - em * k) / 2 + p.ascender * k;
  let x = (w - total * k) / 2;
  ctx.fillStyle = ctx.strokeStyle = getComputedStyle(canvas).color;
  for (const piece of pieces) {
    // Font units are y-up: flip y; origin = pen position on the baseline.
    ctx.setTransform(k * dpr, 0, 0, -k * dpr, x * dpr, baseline * dpr);
    drawInk(ctx, piece.shapes, getComputedStyle(canvas).color);
    x += piece.advance * k;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

const live = new Set<{ canvas: HTMLCanvasElement; project: Project }>();
let watching = false;
/** Repaint on light/dark change so the ink colour follows the theme. */
function watchTheme(): void {
  if (watching) return;
  watching = true;
  const redo = (): void => {
    for (const t of live) {
      if (!t.canvas.isConnected) live.delete(t);
      else paint(t.canvas, t.project, cache.get(t.project.id)?.pieces ?? []);
    }
  };
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redo);
  new MutationObserver(redo).observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] });
}

/**
 * Fill `preview` with a canvas of the font's own "Aa" once the glyphs exist. Hides
 * `placeholder` only when something was drawn.
 */
export function attachThumb(preview: HTMLElement, placeholder: HTMLElement, p: Project): void {
  if (p.glyphCount === 0) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'card-thumb';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  preview.prepend(canvas);
  void load(p).then((pieces) => {
    if (pieces.length === 0) {
      canvas.remove();
      return;
    }
    canvas.hidden = false;
    placeholder.hidden = true;
    paint(canvas, p, pieces);
    live.add({ canvas, project: p });
    watchTheme();
  });
}
