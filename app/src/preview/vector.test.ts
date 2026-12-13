import { describe, expect, it } from 'vitest';
import { hexToHsv, hsvToHex, pushRecent } from './color.ts';
import { buildPdf, buildSvg, type VectorPage } from './vector.ts';

const n = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y, smooth: false });
const page: VectorPage = {
  width: 200, height: 100, bg: '#ffffff', ink: '#ff0000', k: 0.1,
  placed: [{ shapes: { contours: [{ nodes: [n(0, 0), n(500, 0), n(500, 700)] }], strokes: [{ nodes: [n(0, 0), n(300, 300)], width: 80 }] }, ox: 10, oy: 80 }],
  annotations: [{ color: '#0a84ff', width: 0.004, points: [{ x: 0.1, y: 0.1, p: 0.5 }, { x: 0.3, y: 0.2, p: 0.5 }] }],
};

describe('colour helpers', () => {
  it('round-trips hex through HSV', () => {
    for (const c of ['#ff0000', '#2a1b9c', '#00a000', '#ffffff', '#000000']) expect(hsvToHex(hexToHsv(c))).toBe(c);
  });
  it('keeps recents unique, capped, presets out', () => {
    expect(pushRecent(['#111111', '#222222'], '#111111')).toEqual(['#111111', '#222222']);
    expect(pushRecent(['#111111'], '#000000')).toEqual(['#111111']);
    expect(pushRecent(['#111111', '#222222'], '#333333', 2)).toEqual(['#333333', '#111111']);
  });
});

describe('vector export', () => {
  it('SVG holds outline paths in the letter colour', () => {
    const svg = buildSvg(page);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('M10 80'); // contour start at the pen origin
    expect(svg).toContain('stroke="#0a84ff"');
  });
  it('PDF has a valid xref', () => {
    const txt = new TextDecoder().decode(buildPdf(page));
    expect(txt.startsWith('%PDF-1.4')).toBe(true);
    const start = Number(/startxref\n(\d+)/.exec(txt)?.[1]);
    expect(txt.slice(start, start + 4)).toBe('xref');
    expect(txt).toContain('1 0 0 rg');
  });
});
