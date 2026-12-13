import { describe, expect, it } from 'vitest';
import { fitCubics, fitNodes } from './fit.ts';
import { cubicAt, flatten, reverseNodes, signedArea, simplify, type Cubic } from './geometry.ts';
import { brushWidth, expandStroke, freehandContour, monolineStroke, outlinePolygon } from './outline.ts';
import { traceLoops, vectorize } from './trace.ts';
import { emptyGlyph, glyphStatus, node } from './types.ts';

describe('geometry', () => {
  it('signed area is positive for counter-clockwise squares', () => {
    expect(signedArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toBe(100);
  });
  it('reverses a path', () => {
    const nodes = [node(0, 0), node(10, 0), node(10, 10)];
    expect(signedArea(flatten(reverseNodes(nodes), true))).toBe(-signedArea(flatten(nodes, true)));
  });
  it('simplifies a straight run to its ends', () => {
    expect(simplify([{ x: 0, y: 0 }, { x: 1, y: 0.01 }, { x: 2, y: 0 }], 0.1)).toHaveLength(2);
  });
});

describe('curve fitting', () => {
  it('recovers a sampled cubic within tolerance with one or two segments', () => {
    const c: Cubic = [{ x: 0, y: 0 }, { x: 100, y: 300 }, { x: 300, y: 300 }, { x: 400, y: 0 }];
    const pts = Array.from({ length: 60 }, (_, i) => cubicAt(c, i / 59));
    const fit = fitCubics(pts, 1);
    expect(fit.length).toBeLessThanOrEqual(2);
    for (const p of pts) {
      const best = Math.min(...fit.flatMap((f) => Array.from({ length: 2000 }, (_, i) => Math.hypot(cubicAt(f, i / 1999).x - p.x, cubicAt(f, i / 1999).y - p.y))));
      expect(best).toBeLessThan(2);
    }
  });
  it('keeps the corners of a square', () => {
    const sq = [];
    for (let i = 0; i < 10; i++) sq.push({ x: i * 10, y: 0 });
    for (let i = 0; i < 10; i++) sq.push({ x: 100, y: i * 10 });
    for (let i = 0; i < 10; i++) sq.push({ x: 100 - i * 10, y: 100 });
    for (let i = 0; i < 10; i++) sq.push({ x: 0, y: 100 - i * 10 });
    const nodes = fitNodes(sq, 1, true, 60);
    expect(nodes).toHaveLength(4);
    expect(Math.abs(signedArea(flatten(nodes, true)))).toBeCloseTo(10000, -1);
  });
});

describe('outlines', () => {
  it('brush width follows pressure and tilt', () => {
    expect(brushWidth(100, 0.5, Math.PI / 2)).toBeCloseTo(100);
    expect(brushWidth(100, 0, Math.PI / 2)).toBeCloseTo(30);
    expect(brushWidth(100, 0.5, Math.PI / 4)).toBeCloseTo(100); // normal writing tilt does not widen
    expect(brushWidth(100, 0.5, 0)).toBeCloseTo(220);
  });
  it('offsets a straight line into a stadium of the right size', () => {
    const poly = outlinePolygon([{ x: 0, y: 0, w: 20 }, { x: 100, y: 0, w: 20 }]);
    const area = Math.abs(signedArea(poly));
    // 100×20 rectangle plus a circle of radius 10 (polygonal, slightly smaller).
    expect(area).toBeGreaterThan(2000 + Math.PI * 100 * 0.95);
    expect(area).toBeLessThan(2000 + Math.PI * 100 + 1);
  });
  it('freehand strokes become one counter-clockwise contour', () => {
    const samples = Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: Math.sin(i / 6) * 80, pressure: 0.6, altitude: Math.PI / 2 }));
    const c = freehandContour(samples, 60, 2);
    expect(c).not.toBeNull();
    expect(signedArea(flatten(c?.nodes ?? [], true))).toBeGreaterThan(0);
    expect(c?.nodes.length ?? 0).toBeLessThan(40);
  });
  it('monoline strokes fit a centerline and expand to a closed outline', () => {
    const s = monolineStroke(Array.from({ length: 30 }, (_, i) => ({ x: i * 10, y: 0 })), 50, 2);
    expect(s?.nodes.length).toBe(2);
    const outline = s ? expandStroke(s) : null;
    expect(Math.abs(signedArea(flatten(outline?.nodes ?? [], true)))).toBeGreaterThan(290 * 50);
  });
});

describe('trace', () => {
  /** 12×12 mask with a filled 8×8 square that has a 4×4 hole. */
  const ring = (): Uint8Array => {
    const m = new Uint8Array(144);
    for (let y = 2; y < 10; y++) for (let x = 2; x < 10; x++) m[y * 12 + x] = x >= 4 && x < 8 && y >= 4 && y < 8 ? 0 : 1;
    return m;
  };
  it('finds the outer and inner boundary', () => {
    const loops = traceLoops(ring(), 12, 12);
    expect(loops).toHaveLength(2);
    expect(loops.map((l) => Math.abs(signedArea(l))).sort((a, b) => a - b)).toEqual([16, 64]);
  });
  it('vectorizes with opposite windings for ink and hole', () => {
    const contours = vectorize(ring(), 12, 12, { toFont: (p) => ({ x: p.x * 10, y: -p.y * 10 }), minArea: 1 });
    expect(contours).toHaveLength(2);
    const areas = contours.map((c) => signedArea(flatten(c.nodes, true))).sort((a, b) => a - b);
    expect(areas[0]).toBeLessThan(0);
    expect(areas[1]).toBeGreaterThan(0);
    expect(contours.every((c) => c.nodes.length === 4)).toBe(true);
  });
  it('traces a disc as a few smooth curves without spikes', () => {
    const size = 80;
    const m = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) m[y * size + x] = Math.hypot(x + 0.5 - 40, y + 0.5 - 40) < 30 ? 1 : 0;
    const [disc] = vectorize(m, size, size, { toFont: (p) => p });
    expect(disc?.nodes.length).toBeLessThanOrEqual(8);
    for (const p of flatten(disc?.nodes ?? [], true)) expect(Math.abs(Math.hypot(p.x - 40, p.y - 40) - 30)).toBeLessThan(1.2);
  });
});

describe('glyph status', () => {
  it('is empty, in progress or complete', () => {
    const g = emptyGlyph('p', 'A', 1000);
    expect(g.advanceWidth).toBe(600);
    expect(glyphStatus(undefined)).toBe('empty');
    expect(glyphStatus(g)).toBe('empty');
    const layer = g.layers[0];
    if (layer?.kind === 'drawing') layer.contours.push({ nodes: [node(0, 0), node(1, 0), node(1, 1)] });
    expect(glyphStatus(g)).toBe('progress');
    g.complete = true;
    expect(glyphStatus(g)).toBe('complete');
  });
});
