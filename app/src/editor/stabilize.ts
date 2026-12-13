// Live stroke stabilisation (what Procreate calls StreamLine), done while the pen moves
// so the line you SEE while drawing is the line you KEEP.
//
// Position goes through a "One Euro" low-pass filter (Casiez et al. 2012): the cutoff
// frequency rises with pen speed, so slow movement (where hand wobble and sensor noise
// are visible) is smoothed hard, while fast strokes follow the pen closely (little lag).
// Pressure and tilt go through a time-based exponential average so width does not flicker.
//
// Units: the filter works in SCREEN pixels (so smoothing feels the same at any zoom);
// callers convert to font units afterwards.

import type { Pt } from './types.ts';

export interface RawSample {
  /** Screen px. */
  x: number;
  y: number;
  pressure: number;
  altitude: number;
  /** Event time in ms (PointerEvent.timeStamp). */
  t: number;
}

/** Cutoff (Hz) at rest for strength s: 0 = almost raw, 1 = default, 2 = very steady. */
export const minCutoff = (s: number): number => 28 * Math.pow(0.22, Math.min(2.5, Math.max(0, s)));
/** How fast the cutoff rises with speed (Hz per px/s): fast strokes stay responsive. */
const BETA = 0.012;
/** Time constant (ms) of pressure/tilt smoothing. */
const PRESSURE_TAU = 28;

const alphaFor = (cutoff: number, dtSec: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtSec);
};

/** Causal stroke filter. Feed raw samples in order; each call returns the filtered sample. */
export class StrokeFilter {
  private prev: RawSample | null = null;
  private fx = 0;
  private fy = 0;
  private dx = 0;
  private dy = 0;
  private fp = 0;
  private fa = 0;

  constructor(private readonly strength: number) {}

  /** Independent copy (used to filter predicted points without disturbing the real state). */
  clone(): StrokeFilter {
    const c = new StrokeFilter(this.strength);
    c.prev = this.prev;
    c.fx = this.fx;
    c.fy = this.fy;
    c.dx = this.dx;
    c.dy = this.dy;
    c.fp = this.fp;
    c.fa = this.fa;
    return c;
  }

  push(s: RawSample): RawSample {
    const prev = this.prev;
    if (this.strength < 0.02) {
      // Smoothing off: the pen's own path, untouched.
      this.prev = s;
      return { ...s };
    }
    if (!prev) {
      this.fx = s.x;
      this.fy = s.y;
      this.fp = s.pressure;
      this.fa = s.altitude;
    } else {
      // Guard odd timestamps (equal or out of order coalesced events).
      const dt = Math.min(0.05, Math.max(0.002, (s.t - prev.t) / 1000));
      // Smoothed speed decides the cutoff.
      const ad = alphaFor(30, dt);
      this.dx += ad * ((s.x - prev.x) / dt - this.dx);
      this.dy += ad * ((s.y - prev.y) / dt - this.dy);
      const cutoff = minCutoff(this.strength) + BETA * Math.hypot(this.dx, this.dy);
      const a = alphaFor(cutoff, dt);
      this.fx += a * (s.x - this.fx);
      this.fy += a * (s.y - this.fy);
      const ap = 1 - Math.exp(-(dt * 1000) / PRESSURE_TAU);
      this.fp += ap * (s.pressure - this.fp);
      this.fa += ap * (s.altitude - this.fa);
    }
    this.prev = s;
    return { x: this.fx, y: this.fy, pressure: this.fp, altitude: this.fa, t: s.t };
  }

  /**
   * The pen has lifted: let the line catch up to the real end point with a few
   * decaying steps (a smooth tail instead of a straight jump). Returns the extra points.
   */
  finish(): RawSample[] {
    const last = this.prev;
    if (!last) return [];
    const out: RawSample[] = [];
    let t = last.t;
    for (let i = 0; i < 40; i++) {
      t += 8;
      const f = this.push({ ...last, t });
      out.push(f);
      if (Math.hypot(f.x - last.x, f.y - last.y) < 0.35) break;
    }
    return out;
  }
}

/**
 * Pencil pressure at touch-down is often 0 or tiny for the first events, which draws a
 * thin hook at the start of the stroke. Replace the first few pressures by the first
 * settled one.
 */
export function fixStartPressure<T extends { pressure: number }>(samples: T[], count = 4): void {
  const ref = samples[Math.min(count, samples.length - 1)];
  if (!ref) return;
  for (let i = 0; i < Math.min(count, samples.length); i++) {
    const s = samples[i];
    if (s && s.pressure < ref.pressure) s.pressure = ref.pressure;
  }
}

/** Distance between two points (screen or font). */
export const gap = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
