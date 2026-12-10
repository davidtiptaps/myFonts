import { describe, expect, it } from 'vitest';
import { boundsOf, cubicAt, distToSegment, flatten, normalize, pointInPolygon, segments, signedArea, type Cubic } from './geometry.ts';
import { node, type PathNode } from './types.ts';

describe('geometry primitives', () => {
  it('cubicAt hits its end points and midpoint of a straight cubic', () => {
    const c: Cubic = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }];
    expect(cubicAt(c, 0)).toEqual({ x: 0, y: 0 });
    expect(cubicAt(c, 1)).toEqual({ x: 30, y: 0 });
    expect(cubicAt(c, 0.5).x).toBeCloseTo(15);
  });

  it('segments: closed path has n segments, open n-1', () => {
    const sq: PathNode[] = [node(0, 0), node(10, 0), node(10, 10), node(0, 10)];
    expect(segments(sq, true)).toHaveLength(4);
    expect(segments(sq, false)).toHaveLength(3);
    expect(segments([], true)).toHaveLength(0);
  });

  it('flatten does not repeat the start of a closed path and samples curves', () => {
    const sq: PathNode[] = [node(0, 0), node(10, 0), node(10, 10), node(0, 10)];
    expect(flatten(sq, true)).toHaveLength(4);
    expect(flatten(sq, false)).toHaveLength(4);
    const curve: PathNode[] = [{ ...node(0, 0), ox: 0, oy: 10 }, { ...node(10, 0), ix: 10, iy: 10 }];
    expect(flatten(curve, false, 8)).toHaveLength(1 + 8);
    expect(flatten([], true)).toEqual([]);
  });

  it('signed area flips sign with winding', () => {
    const ccw = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }];
    expect(signedArea(ccw)).toBe(12);
    expect(signedArea([...ccw].reverse())).toBe(-12);
  });

  it('pointInPolygon distinguishes inside from outside (concave too)', () => {
    const l = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }];
    expect(pointInPolygon({ x: 2, y: 8 }, l)).toBe(true);
    expect(pointInPolygon({ x: 8, y: 2 }, l)).toBe(true);
    expect(pointInPolygon({ x: 8, y: 8 }, l)).toBe(false);
    expect(pointInPolygon({ x: -1, y: 5 }, l)).toBe(false);
  });

  it('distToSegment measures to the nearest point, clamped at the ends', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 10, y: 0 };
    expect(distToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
    expect(distToSegment({ x: 13, y: 4 }, a, b)).toBe(5);
    expect(distToSegment({ x: 3, y: 4 }, a, a)).toBe(5); // degenerate segment
  });

  it('boundsOf and normalize', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ x: 1, y: 5 }, { x: -2, y: 3 }, { x: 4, y: -1 }])).toEqual({ minX: -2, minY: -1, maxX: 4, maxY: 5 });
    const n = normalize({ x: 3, y: 4 });
    expect(n.x).toBeCloseTo(0.6);
    expect(n.y).toBeCloseTo(0.8);
    expect(normalize({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });
});
