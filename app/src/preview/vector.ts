// Vector export of the Type Preview (SVG and PDF) using the glyphs' real outlines.
// Pure (no DOM): positions are baked into absolute page coordinates (y down, CSS px = SVG user units = PDF points).
// Monoline strokes are expanded to filled outlines (expandStroke), so the output is outline-only like a font.

import { expandStroke } from '../editor/outline.ts';
import type { PathNode, Shapes } from '../editor/types.ts';
import { hexToRgb01 } from './color.ts';
import type { InkStroke } from './ink.ts';

export interface PlacedShapes {
  shapes: Shapes;
  /** Pen origin on the baseline, px from the page's top-left. */
  ox: number;
  oy: number;
  /** Size multiplier (automatic ordinals draw at 0.6). */
  scale?: number;
}

export interface VectorPage {
  width: number;
  height: number;
  bg: string;
  /** Letter colour. */
  ink: string;
  /** Font units → px. */
  k: number;
  placed: PlacedShapes[];
  annotations: readonly InkStroke[];
}

type Seg = ['M', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** A glyph's closed outlines as page-space path segments. */
function glyphSegs(p: PlacedShapes, k0: number): Seg[] {
  const out: Seg[] = [];
  const k = k0 * (p.scale ?? 1);
  const X = (x: number): number => p.ox + x * k;
  const Y = (y: number): number => p.oy - y * k; // font y is up
  const loops: PathNode[][] = p.shapes.contours.map((c) => c.nodes);
  for (const s of p.shapes.strokes) {
    const c = expandStroke(s);
    if (c) loops.push(c.nodes);
  }
  for (const nodes of loops) {
    const first = nodes[0];
    if (!first) continue;
    out.push(['M', X(first.x), Y(first.y)]);
    for (let i = 1; i <= nodes.length; i++) {
      const a = nodes[i - 1] as PathNode;
      const b = nodes[i % nodes.length] as PathNode;
      out.push(['C', X(a.ox), Y(a.oy), X(b.ix), Y(b.iy), X(b.x), Y(b.y)]);
    }
    out.push(['Z']);
  }
  return out;
}

/** Annotation stroke as pieces: cubic from `from` to `to` with a width (quadratic control raised to cubic). */
interface Piece { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number; x3: number; y3: number; w: number; dot?: boolean }

function annotationPieces(s: InkStroke, px: number): Piece[] {
  const pts = s.points;
  const first = pts[0];
  if (!first) return [];
  const base = s.width * px;
  if (pts.length === 1) {
    const r = (base * (0.5 + first.p)) / 2;
    const x = first.x * px;
    const y = first.y * px;
    return [{ x0: x, y0: y, x1: x, y1: y, x2: x, y2: y, x3: x, y3: y, w: r * 2, dot: true }];
  }
  const res: Piece[] = [];
  let prev = { x: first.x * px, y: first.y * px };
  for (let i = 1; i < pts.length; i++) {
    const c = pts[i] as (typeof pts)[number];
    const n = pts[i + 1];
    const end = n ? { x: ((c.x + n.x) / 2) * px, y: ((c.y + n.y) / 2) * px } : { x: c.x * px, y: c.y * px };
    const cx = c.x * px;
    const cy = c.y * px;
    res.push({
      x0: prev.x, y0: prev.y,
      x1: prev.x + (2 / 3) * (cx - prev.x), y1: prev.y + (2 / 3) * (cy - prev.y),
      x2: end.x + (2 / 3) * (cx - end.x), y2: end.y + (2 / 3) * (cy - end.y),
      x3: end.x, y3: end.y, w: base * (0.5 + c.p),
    });
    prev = end;
  }
  return res;
}

const f = (n: number): string => (Math.round(n * 100) / 100).toString();

export function buildSvg(pg: VectorPage): string {
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${f(pg.width)}" height="${f(pg.height)}" viewBox="0 0 ${f(pg.width)} ${f(pg.height)}">`);
  parts.push(`<rect width="100%" height="100%" fill="${pg.bg}"/>`);
  parts.push(`<g fill="${pg.ink}" fill-rule="nonzero">`);
  for (const p of pg.placed) {
    const d = glyphSegs(p, pg.k)
      .map((s) => (s[0] === 'Z' ? 'Z' : s[0] === 'M' ? `M${f(s[1])} ${f(s[2])}` : `C${f(s[1])} ${f(s[2])} ${f(s[3])} ${f(s[4])} ${f(s[5])} ${f(s[6])}`))
      .join('');
    if (d) parts.push(`<path d="${d}"/>`);
  }
  parts.push('</g>');
  if (pg.annotations.length) {
    parts.push('<g fill="none" stroke-linecap="round" stroke-linejoin="round">');
    for (const s of pg.annotations) {
      for (const pc of annotationPieces(s, pg.width)) {
        if (pc.dot) parts.push(`<circle cx="${f(pc.x0)}" cy="${f(pc.y0)}" r="${f(pc.w / 2)}" fill="${s.color}" stroke="none"/>`);
        else parts.push(`<path d="M${f(pc.x0)} ${f(pc.y0)}C${f(pc.x1)} ${f(pc.y1)} ${f(pc.x2)} ${f(pc.y2)} ${f(pc.x3)} ${f(pc.y3)}" stroke="${s.color}" stroke-width="${f(pc.w)}"/>`);
      }
    }
    parts.push('</g>');
  }
  parts.push('</svg>');
  return parts.join('\n');
}

/** Single-page PDF (1.4, uncompressed, no fonts: everything is path data). Returns the file bytes. */
export function buildPdf(pg: VectorPage): Uint8Array<ArrayBuffer> {
  const H = pg.height;
  const rgb = (c: string): string => hexToRgb01(c).map((n) => f(n)).join(' ');
  const Y = (y: number): number => H - y; // PDF y is up
  const ops: string[] = [];
  ops.push(`${rgb(pg.bg)} rg 0 0 ${f(pg.width)} ${f(H)} re f`);
  ops.push(`${rgb(pg.ink)} rg`);
  for (const p of pg.placed) {
    const segs = glyphSegs(p, pg.k);
    if (segs.length === 0) continue;
    const body = segs
      .map((s) => (s[0] === 'Z' ? 'h' : s[0] === 'M' ? `${f(s[1])} ${f(Y(s[2]))} m` : `${f(s[1])} ${f(Y(s[2]))} ${f(s[3])} ${f(Y(s[4]))} ${f(s[5])} ${f(Y(s[6]))} c`))
      .join(' ');
    ops.push(`${body} f`); // nonzero winding, like the font
  }
  if (pg.annotations.length) ops.push('1 J 1 j');
  for (const s of pg.annotations) {
    for (const pc of annotationPieces(s, pg.width)) {
      if (pc.dot) {
        ops.push(`${rgb(s.color)} rg ${f(pc.x0)} ${f(Y(pc.y0))} m ${f(pc.x0 + 0.01)} ${f(Y(pc.y0))} l ${rgb(s.color)} RG ${f(pc.w)} w S`);
      } else {
        ops.push(`${rgb(s.color)} RG ${f(pc.w)} w ${f(pc.x0)} ${f(Y(pc.y0))} m ${f(pc.x1)} ${f(Y(pc.y1))} ${f(pc.x2)} ${f(Y(pc.y2))} ${f(pc.x3)} ${f(Y(pc.y3))} c S`);
      }
    }
  }
  const stream = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pg.width)} ${f(H)}] /Contents 4 0 R /Resources << >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  // Everything is ASCII, so string length == byte length and xref offsets can be counted on the string.
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out) as Uint8Array<ArrayBuffer>;
}
