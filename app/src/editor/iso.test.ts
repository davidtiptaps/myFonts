import { describe, expect, it } from 'vitest';
import { traceIso } from './trace.ts';

describe('traceIso', () => {
  it('contours an antialiased disc at sub-pixel accuracy, with a hole', () => {
    const n = 60;
    const f = new Uint8Array(n * n).fill(255);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - 30, y + 0.5 - 30);
      // ring: ink between radius 10 and 20, 1px antialias ramp
      const cov = Math.max(0, Math.min(1, d - 9.5)) * Math.max(0, Math.min(1, 20.5 - d));
      f[y * n + x] = Math.round(255 * (1 - cov));
    }
    const loops = traceIso(f, n, n, 128);
    expect(loops.length).toBe(2);
    const radii = loops.map((l) => l.reduce((s, p) => s + Math.hypot(p.x - 30, p.y - 30), 0) / l.length).sort((a, b) => a - b);
    expect(radii[0]).toBeCloseTo(10, 0);
    expect(radii[1]).toBeCloseTo(20, 0);
  });
});
