import { describe, expect, it } from 'vitest';
import { bowNodes, classifyStroke, slideBend } from './quickshape.ts';
import type { PathNode } from './types.ts';

const line = (n: number, wob = 0) => Array.from({ length: n + 1 }, (_, i) => ({ x: (i / n) * 400, y: Math.sin(i) * wob }));

describe('quickshape', () => {
  it('snaps a wobbly straight stroke to a line', () => {
    const s = classifyStroke(line(20, 4));
    expect(s.kind).toBe('line');
    expect(s.bend).toBe(0);
  });
  it('recognises a single bow as an arc with the right bend', () => {
    const pts = Array.from({ length: 21 }, (_, i) => ({ x: (i / 20) * 400, y: 4 * 60 * (i / 20) * (1 - i / 20) }));
    const s = classifyStroke(pts);
    expect(s.kind).toBe('arc');
    expect(Math.abs(Math.abs(s.bend) - 60)).toBeLessThan(2);
  });
  it('keeps S-curves and closed loops as smoothed paths', () => {
    const sCurve = Array.from({ length: 21 }, (_, i) => ({ x: i * 20, y: Math.sin((i / 20) * Math.PI * 2) * 80 }));
    expect(classifyStroke(sCurve).kind).toBe('smooth');
    const loop = Array.from({ length: 30 }, (_, i) => ({ x: Math.cos(i / 4.7) * 100, y: Math.sin(i / 4.7) * 100 }));
    expect(classifyStroke(loop).kind).toBe('smooth');
  });
  it('slides the bend across the chord and snaps tiny bends flat', () => {
    const shape = { kind: 'line' as const, a: { x: 0, y: 0 }, b: { x: 400, y: 0 }, bend: 0 };
    const up = slideBend(shape, { x: 400, y: 0 }, { x: 400, y: 50 });
    expect(Math.abs(up)).toBeCloseTo(50);
    expect(slideBend(shape, { x: 400, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(0);
    const [a, b] = bowNodes(shape.a, shape.b, 5) as [PathNode, PathNode];
    expect([a.ox, a.oy, b.ix, b.iy]).toEqual([0, 0, 400, 0]);
    const [c] = bowNodes(shape.a, shape.b, 60) as [PathNode, PathNode];
    expect(Math.abs(c.oy)).toBeCloseTo(80);
  });
});
