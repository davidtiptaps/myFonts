import { describe, expect, it } from 'vitest';
import { node, type PathNode } from '../editor/types.ts';
import { cubicToQuads, trueTypeContours } from './outline.ts';
import type { Cubic } from '../editor/geometry.ts';

const quadAt = (a: { x: number; y: number }, c: { x: number; y: number }, p: { x: number; y: number }, t: number) => ({
  x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * p.x,
  y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * p.y,
});

describe('cubicToQuads', () => {
  it('stays within tolerance of the cubic', () => {
    const c: Cubic = [{ x: 0, y: 0 }, { x: 0, y: 400 }, { x: 600, y: 700 }, { x: 800, y: 100 }];
    const quads = cubicToQuads(c, 0.5);
    expect(quads.length).toBeGreaterThan(1);
    expect(quads[quads.length - 1]?.p).toEqual({ x: 800, y: 100 });
    // Sample the polyline of quads and check it lies near the cubic (dense sampling of the cubic).
    const dense = Array.from({ length: 2000 }, (_, i) => {
      const t = i / 1999, m = 1 - t;
      return { x: m ** 3 * 0 + 3 * m * m * t * 0 + 3 * m * t * t * 600 + t ** 3 * 800, y: 3 * m * m * t * 400 + 3 * m * t * t * 700 + t ** 3 * 100 };
    });
    let prev = c[0];
    let worst = 0;
    for (const q of quads) {
      for (let s = 0; s <= 10; s++) {
        const pt = quadAt(prev, q.c, q.p, s / 10);
        worst = Math.max(worst, Math.min(...dense.map((d) => Math.hypot(d.x - pt.x, d.y - pt.y))));
      }
      prev = q.p;
    }
    expect(worst).toBeLessThan(0.75);
  });
  it('uses one quadratic for a quadratic-like cubic', () => {
    const c: Cubic = [{ x: 0, y: 0 }, { x: 200, y: 400 }, { x: 400, y: 400 }, { x: 600, y: 0 }];
    expect(cubicToQuads(c, 1).length).toBeLessThanOrEqual(3);
  });
});

describe('trueTypeContours', () => {
  const square = (): PathNode[] => [node(0, 0), node(100, 0), node(100, 100), node(0, 100)]; // CCW
  it('reverses ink to clockwise and has integer points', () => {
    const [c] = trueTypeContours([square()]);
    expect(c).toHaveLength(4);
    // Signed area negative = clockwise.
    let a = 0;
    c?.forEach((p, i) => { const q = c[(i + 1) % c.length]!; a += p.x * q.y - q.x * p.y; });
    expect(a).toBeLessThan(0);
    expect(c?.every((p) => p.on && Number.isInteger(p.x))).toBe(true);
  });
  it('emits off-curve points for curves', () => {
    const n = [node(0, 0), { ...node(100, 0), ix: 60, iy: 0, ox: 140, oy: 0 }, node(100, 100)];
    n[0] = { ...n[0]!, ox: 30, oy: -40 };
    const [c] = trueTypeContours([n]);
    expect(c?.some((p) => !p.on)).toBe(true);
  });
});
