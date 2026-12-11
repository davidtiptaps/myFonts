import { describe, expect, it } from 'vitest';
import { rotateNodeFrom, rotatePt, type PathNode } from './types.ts';

describe('rotation helpers', () => {
  it('rotates counter-clockwise about a centre (y up)', () => {
    const p = rotatePt(10, 0, { x: 0, y: 0 }, Math.PI / 2);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(10);
  });
  it('rotates a node and its handles from the original', () => {
    const orig: PathNode = { x: 10, y: 0, ix: 5, iy: 0, ox: 15, oy: 0, smooth: true };
    const n: PathNode = { ...orig };
    rotateNodeFrom(n, orig, { x: 0, y: 0 }, Math.PI);
    expect(n.x).toBeCloseTo(-10);
    expect(n.ix).toBeCloseTo(-5);
    expect(n.ox).toBeCloseTo(-15);
    rotateNodeFrom(n, orig, { x: 0, y: 0 }, 0);
    expect(n.x).toBeCloseTo(10);
  });
});
