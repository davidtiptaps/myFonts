import { describe, expect, it } from 'vitest';
import { StrokeFilter, fixStartPressure, type RawSample } from './stabilize.ts';

/** A straight 200 px stroke at 400 px/s sampled at 240 Hz, with ±1.5 px of hand/sensor jitter. */
function jittery(): RawSample[] {
  const out: RawSample[] = [];
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 3;
  for (let i = 0; i < 120; i++) out.push({ x: i * (400 / 240), y: 100 + rnd(), pressure: 0.5, altitude: 1, t: i * (1000 / 240) });
  return out;
}

const wobble = (pts: { y: number }[]): number => Math.sqrt(pts.reduce((a, p) => a + (p.y - 100) ** 2, 0) / pts.length);

describe('stroke stabiliser', () => {
  it('reduces jitter, more at higher strength', () => {
    const run = (s: number): number => {
      const f = new StrokeFilter(s);
      return wobble(jittery().map((p) => f.push(p)).slice(20));
    };
    const raw = wobble(jittery().slice(20));
    expect(run(0)).toBeCloseTo(raw, 5);
    expect(run(1)).toBeLessThan(raw * 0.7);
    expect(run(2)).toBeLessThan(run(1));
  });
  it('lags only a little at default strength, and catches up on finish', () => {
    const f = new StrokeFilter(1);
    const raw = jittery();
    const out = raw.map((p) => f.push(p));
    const lag = (raw.at(-1)?.x ?? 0) - (out.at(-1)?.x ?? 0);
    expect(lag).toBeLessThan(14);
    const tail = f.finish();
    const end = tail.at(-1) ?? out.at(-1);
    expect(Math.abs((end?.x ?? 0) - (raw.at(-1)?.x ?? 0))).toBeLessThan(0.5);
  });
  it('replaces the first near-zero pressures with the first settled one', () => {
    const s = [0, 0.02, 0.3, 0.4, 0.45, 0.5].map((pressure) => ({ pressure }));
    fixStartPressure(s);
    expect(s.map((p) => p.pressure)).toEqual([0.45, 0.45, 0.45, 0.45, 0.45, 0.5]);
  });
});
