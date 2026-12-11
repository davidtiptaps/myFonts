// Drawing glyphs on a 2D canvas. Paths are built in font units; callers set a
// transform that flips y (font y-up → canvas y-down).

import type { Project } from '../library/model.ts';
import { exportShapes } from '../layers/model.ts';
import type { Glyph, PathNode, Shapes } from './types.ts';

export function appendPath(path: Path2D, nodes: readonly PathNode[], closed: boolean): void {
  const first = nodes[0];
  if (!first) return;
  path.moveTo(first.x, first.y);
  const n = nodes.length;
  for (let i = 1; i < (closed ? n + 1 : n); i++) {
    const a = nodes[i - 1] as PathNode;
    const b = nodes[i % n] as PathNode;
    path.bezierCurveTo(a.ox, a.oy, b.ix, b.iy, b.x, b.y);
  }
  if (closed) path.closePath();
}

export function contoursPath(glyph: Pick<Shapes, 'contours'>): Path2D {
  const p = new Path2D();
  for (const c of glyph.contours) appendPath(p, c.nodes, true);
  return p;
}

/**
 * Draw the glyph's ink: filled contours (nonzero winding, so overlapping
 * brush strokes merge and reversed contours cut holes) and monoline strokes
 * as round-capped canvas strokes, which match their expanded outlines.
 */
export function drawInk(ctx: CanvasRenderingContext2D, glyph: Shapes, color: string): void {
  ctx.fillStyle = color;
  ctx.fill(contoursPath(glyph), 'nonzero');
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of glyph.strokes) {
    const p = new Path2D();
    appendPath(p, s.nodes, false);
    if (s.nodes.length === 1) {
      const only = s.nodes[0] as PathNode;
      p.lineTo(only.x + 0.01, only.y);
    }
    ctx.lineWidth = s.width;
    ctx.stroke(p);
  }
}

/**
 * Draw every visible layer bottom to top at its opacity, in a font-unit
 * transform (y up). Reference images are drawn with a local y flip so they
 * appear upright; (x, y) is the image's bottom-left corner.
 */
export function drawLayers(ctx: CanvasRenderingContext2D, glyph: Glyph, ink: string, image: (id: string) => CanvasImageSource | undefined): void {
  for (const layer of glyph.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    if (layer.kind === 'drawing') drawInk(ctx, layer, ink);
    else {
      const img = image(layer.imageId);
      if (img) {
        // Rotate about the image centre, then flip (image rows run downward, font y runs up).
        ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
        if (layer.rotation) ctx.rotate(layer.rotation);
        ctx.scale(1, -1);
        ctx.drawImage(img, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
      }
    }
    ctx.restore();
  }
}

/** Thumbnail: the em (descender..ascender) fitted into the canvas, glyph centred on its advance. */
export function renderThumbnail(canvas: HTMLCanvasElement, glyph: Glyph | undefined, project: Project, color: string): void {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!glyph) return;
  const em = project.ascender - project.descender;
  const s = ((h * 0.86) / em) * dpr;
  const tx = (canvas.width - glyph.advanceWidth * s) / 2;
  const ty = canvas.height / 2 + ((project.ascender + project.descender) / 2) * s;
  ctx.setTransform(s, 0, 0, -s, tx, ty);
  drawInk(ctx, exportShapes(glyph), color);
}
