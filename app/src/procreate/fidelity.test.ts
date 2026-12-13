// Fidelity check: trace every cell of a real (user-drawn) Procreate sheet, rasterize the
// resulting outlines and compare them with the source ink. Writes overlay PNGs when
// FIDELITY_OUT=<dir> is set. Skipped when the fixture is missing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { flatten } from '../editor/geometry.ts';
import { createProject } from '../library/model.ts';
import { LEGACY_SHEET_ROWS, blurLuma, blurSigmaFor, CELL_PX, cellGeometry, cellOrigin, lumaOf, otsuThreshold, SHEET_CELLS, SHEET_H, SHEET_W, traceCell, type TracedCell } from './sheet.ts';
import { smoothingToError } from './import-sheet.ts';

const FIXTURE = new URL('./fixtures/sheet.png', import.meta.url);
const project = createProject({ name: 'T' }, 'p', 0, []);

/** Catmull-Rom resample of an RGBA image to SHEET_W x SHEET_H (stand-in for canvas drawImage 'high'). */
function resample(src: PNG): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SHEET_W * SHEET_H * 4);
  const kx = src.width / SHEET_W;
  const H7 = LEGACY_SHEET_ROWS * CELL_PX; // the fixture is an older 7-row sheet; rows below stay transparent (= paper)
  const ky = src.height / H7;
  const w = (t: number): number[] => [(-t * t * t + 2 * t * t - t) / 2, (3 * t * t * t - 5 * t * t + 2) / 2, (-3 * t * t * t + 4 * t * t + t) / 2, (t * t * t - t * t) / 2];
  const px = (x: number, y: number, c: number): number => src.data[(Math.min(src.height - 1, Math.max(0, y)) * src.width + Math.min(src.width - 1, Math.max(0, x))) * 4 + c] as number;
  for (let y = 0; y < H7; y++) {
    const sy = (y + 0.5) * ky - 0.5;
    const y0 = Math.floor(sy);
    const wy = w(sy - y0);
    for (let x = 0; x < SHEET_W; x++) {
      const sx = (x + 0.5) * kx - 0.5;
      const x0 = Math.floor(sx);
      const wx = w(sx - x0);
      for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += (wx[i] as number) * (wy[j] as number) * px(x0 - 1 + i, y0 - 1 + j, c);
        out[(y * SHEET_W + x) * 4 + c] = v;
      }
    }
  }
  return out;
}

/** Even-odd coverage of the traced outlines in cell pixel space (SS x supersampled), 0..1 per pixel. */
function rasterize(t: TracedCell, ss = 4): Float32Array {
  const g = cellGeometry(project);
  const polys = t.contours.map((c) => flatten(c.nodes, true, 24).map((p) => ({ x: (p.x - t.shift) * g.scale, y: g.baseline - p.y * g.scale })));
  const cov = new Float32Array(CELL_PX * CELL_PX);
  for (let sy = 0; sy < CELL_PX * ss; sy++) {
    const y = (sy + 0.5) / ss;
    const xs: number[] = [];
    for (const poly of polys) for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if ((a.y <= y) !== (b.y <= y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k]! * ss - 0.5));
      const to = Math.min(CELL_PX * ss - 1, Math.ceil(xs[k + 1]! * ss - 0.5) - 1);
      for (let sx = from; sx <= to; sx++) cov[Math.floor(sy / ss) * CELL_PX + Math.floor(sx / ss)]! += 1 / (ss * ss);
    }
  }
  return cov;
}

/**
 * Edge wobble in px: resample each outline every 1 px, compare to a copy smoothed over ~8 px,
 * and take the RMS gap (gaps over 1.5 px are real corners/ends and ignored).
 */
function wobble(t: TracedCell): { sum: number; n: number } {
  const g = cellGeometry(project);
  let sum = 0;
  let n = 0;
  for (const c of t.contours) {
    const poly = flatten(c.nodes, true, 24).map((p) => ({ x: p.x * g.scale, y: -p.y * g.scale }));
    const pts: { x: number; y: number }[] = [];
    let carry = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      for (let d = carry; d < len; d += 1) pts.push({ x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len });
      carry = ((carry - len) % 1 + 1) % 1 === 0 ? 0 : 1 - ((len - carry) % 1);
    }
    const m = pts.length;
    if (m < 20) continue;
    for (let i = 0; i < m; i++) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      for (let d = -8; d <= 8; d++) {
        const q = pts[(i + d + m) % m]!;
        const wgt = Math.exp(-(d * d) / 32);
        sx += q.x * wgt;
        sy += q.y * wgt;
        sw += wgt;
      }
      const gap = Math.hypot(pts[i]!.x - sx / sw, pts[i]!.y - sy / sw);
      if (gap < 1.5) {
        sum += gap * gap;
        n++;
      }
    }
  }
  return { sum, n };
}

describe.skipIf(!existsSync(FIXTURE))('import fidelity (real sheet)', () => {
  it('traced outlines match the source ink', () => {
    const src = PNG.sync.read(readFileSync(FIXTURE));
    const rawLuma = lumaOf(resample(src), SHEET_W * SHEET_H);
    // Same preparation as the app (blur), but compare against the UNblurred picture.
    const luma = process.env.NOBLUR ? rawLuma : blurLuma(rawLuma, SHEET_W, SHEET_H, blurSigmaFor(src.width));
    const threshold = otsuThreshold(luma);
    const settings = { threshold, errorPx: smoothingToError(Number(process.env.SMOOTH ?? 20)), sideBearing: 50 };
    const out = process.env.FIDELITY_OUT;
    if (out) mkdirSync(out, { recursive: true });
    const wob = { sum: 0, n: 0 };
    let nodes = 0;
    const rows: { ch: string; iou: number; dev: number; maxdev: number }[] = [];
    SHEET_CELLS.forEach((ch, index) => {
      if (ch === null) return;
      const t = traceCell(luma, SHEET_W, index, project, settings);
      if (!t) return;
      for (const c of t.contours) nodes += c.nodes.length;
      const o = cellOrigin(index);
      const cov = rasterize(t);
      // Source: grey coverage (0 paper .. 1 ink) with the same threshold mapping as the tracer.
      wob.sum += wobble(t).sum;
      wob.n += wobble(t).n;
      let inter = 0;
      let uni = 0;
      let xor = 0;
      let perim = 0;
      const ink = (x: number, y: number): number => (x < 0 || y < 0 || x >= CELL_PX || y >= CELL_PX ? 0 : (rawLuma[(o.y + y) * SHEET_W + o.x + x] as number) < threshold ? 1 : 0);
      for (let y = 5; y < CELL_PX - 5; y++) for (let x = 5; x < CELL_PX - 5; x++) {
        if (y < 46 && x >= CELL_PX - 80) continue;
        const s = ink(x, y);
        const r = cov[y * CELL_PX + x] as number;
        inter += Math.min(s, r);
        uni += Math.max(s, r);
        xor += Math.abs(s - r);
        if (s && (!ink(x - 1, y) || !ink(x + 1, y) || !ink(x, y - 1) || !ink(x, y + 1))) perim++;
      }
      // Worst-case deviation: ink pixels with no rendered ink within R px (and vice versa).
      let far = 0;
      const R = 2;
      for (let y = 5; y < CELL_PX - 5; y++) for (let x = 5; x < CELL_PX - 5; x++) {
        if (y < 46 && x >= CELL_PX - 80) continue;
        const s = ink(x, y);
        const r = (cov[y * CELL_PX + x] as number) > 0.5 ? 1 : 0;
        if (!s && !r) continue;
        const other = s ? (xx: number, yy: number) => (cov[yy * CELL_PX + xx] as number) > 0.5 : (xx: number, yy: number) => ink(xx, yy) === 1;
        if (s && r) continue;
        let near = false;
        for (let dy = -R; dy <= R && !near; dy++) for (let dx = -R; dx <= R; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < CELL_PX && y + dy < CELL_PX && other(x + dx, y + dy)) { near = true; break; }
        if (!near) far++;
      }
      rows.push({ ch, iou: inter / uni, dev: xor / Math.max(1, perim), maxdev: far });
      if (out) {
        // Overlay: source ink in red, outline coverage in blue; overlap reads dark purple.
        const png = new PNG({ width: CELL_PX, height: CELL_PX });
        for (let i = 0; i < CELL_PX * CELL_PX; i++) {
          const s = ink(i % CELL_PX, Math.floor(i / CELL_PX));
          const r = cov[i] as number;
          png.data[i * 4] = 255 - 255 * r;
          png.data[i * 4 + 1] = 255 - 255 * Math.max(s, r);
          png.data[i * 4 + 2] = 255 - 255 * s;
          png.data[i * 4 + 3] = 255;
        }
        writeFileSync(`${out}/cell-${index}.png`, PNG.sync.write(png));
        // Big view (6x) of the outline alone, with its on-curve nodes, to judge smoothness.
        const Z = 6;
        const big = new PNG({ width: CELL_PX * Z, height: CELL_PX * Z });
        big.data.fill(255);
        const g = cellGeometry(project);
        const set = (x: number, y: number, rgb: number[]): void => {
          if (x < 0 || y < 0 || x >= CELL_PX * Z || y >= CELL_PX * Z) return;
          for (let c = 0; c < 3; c++) big.data[(y * CELL_PX * Z + x) * 4 + c] = rgb[c] as number;
        };
        for (const c of t.contours) {
          const pts = flatten(c.nodes, true, 24);
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i]!;
            const b = pts[(i + 1) % pts.length]!;
            const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * g.scale * Z) + 1;
            for (let k = 0; k <= n; k++) set(Math.round(((a.x + (b.x - a.x) * (k / n) - t.shift) * g.scale) * Z), Math.round((g.baseline - (a.y + (b.y - a.y) * (k / n)) * g.scale) * Z), [0, 0, 0]);
          }
          for (const nd of c.nodes) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) set(Math.round((nd.x - t.shift) * g.scale * Z) + dx, Math.round((g.baseline - nd.y * g.scale) * Z) + dy, [230, 0, 0]);
        }
        writeFileSync(`${out}/big-${index}.png`, PNG.sync.write(big));
      }
    });
    const mean = (f: (r: (typeof rows)[number]) => number): number => rows.reduce((a, r) => a + f(r), 0) / rows.length;
    const worst = [...rows].sort((a, b) => a.iou - b.iou).slice(0, 5).map((r) => `${r.ch}:${r.iou.toFixed(3)}`);
    console.log(`cells ${rows.length}  threshold ${threshold}  meanIoU ${mean((r) => r.iou).toFixed(4)}  meanEdgeDev ${mean((r) => r.dev).toFixed(3)}px  wobble ${Math.sqrt(wob.sum / wob.n).toFixed(3)}px  nodes ${nodes}  worst ${worst.join(' ')}  farPx ${rows.reduce((a, r) => a + r.maxdev, 0)} (${[...rows].sort((a, b) => b.maxdev - a.maxdev).slice(0, 4).map((r) => `${r.ch}:${r.maxdev}`).join(' ')})`);
    // Strokes are only ~6 px wide, so IoU is dominated by sub-pixel edge placement: the real
    // limits are the mean edge offset, edge roughness, and no ink further than 2 px from the source.
    expect(mean((r) => r.iou)).toBeGreaterThan(0.87);
    expect(mean((r) => r.dev)).toBeLessThan(0.5);
    expect(Math.sqrt(wob.sum / wob.n)).toBeLessThan(0.35);
    expect(rows.reduce((a, r) => a + r.maxdev, 0)).toBe(0);
  }, 120000);
});
