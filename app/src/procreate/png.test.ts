import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePng } from './png.ts';

describe('encodePng', () => {
  it('writes a valid PNG whose pixels decode back', async () => {
    const w = 5;
    const heights = [2, 3];
    const px = (x: number, y: number): [number, number, number] => [x * 40, y * 30, (x + y) * 10];
    let row = 0;
    const blob = await encodePng(w, heights, (i) => {
      const h = heights[i] as number;
      const d = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...px(x, row + y), 255], (y * w + x) * 4);
      row += h;
      return d;
    });
    const b = new Uint8Array(await blob.arrayBuffer());
    expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const dv = new DataView(b.buffer);
    expect(dv.getUint32(16)).toBe(w);
    expect(dv.getUint32(20)).toBe(5);
    const idatLen = dv.getUint32(33);
    const raw = inflateSync(b.subarray(41, 41 + idatLen));
    expect(raw.length).toBe(5 * (1 + w * 3));
    for (let y = 0; y < 5; y++) {
      expect(raw[y * (1 + w * 3)]).toBe(0);
      for (let x = 0; x < w; x++) expect([...raw.subarray(y * (1 + w * 3) + 1 + x * 3, y * (1 + w * 3) + 4 + x * 3)]).toEqual(px(x, y));
    }
  });
});
