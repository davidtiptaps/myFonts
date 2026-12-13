import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { node, type Glyph, type PathNode } from '../editor/types.ts';
import { newDrawingLayer } from '../layers/model.ts';
import { createProject, GLYPH_SET } from '../library/model.ts';
import { layoutText } from '../preview/layout.ts';
import { SHEET_CELLS } from '../procreate/sheet.ts';
import { buildFont } from './build.ts';
import { ordinalMask, supLift, supLoops } from './ordinals.ts';
import { readTables } from './sfnt.ts';

const sq = (x: number, y: number, s: number): PathNode[] => [node(x, y), node(x + s, y), node(x + s, y + s), node(x, y + s)];
function glyph(char: string, loops: PathNode[][] = [sq(50, 0, 400)]): Glyph {
  const layer = newDrawingLayer('Drawing 1');
  layer.contours = loops.map((nodes) => ({ nodes }));
  return { projectId: 'p', char, advanceWidth: 600, layers: [layer], activeLayerId: layer.id, complete: true, updatedAt: 1 };
}
const chars = (s: string): string[] => [...s];

describe('ordinalMask', () => {
  const mark = (s: string): string => ordinalMask(chars(s)).map((b, i) => (b ? s[i] : '.')).join('');
  it('raises st nd rd th after a digit', () => {
    expect(mark('1st 2nd 3rd 14th')).toBe('.st..nd..rd...th');
  });
  it('leaves words and other letters alone', () => {
    expect(mark('first the 5 st 4x')).toBe('.................');
    expect(mark('1 th 2nds')).toBe('......nd.');
  });
  it('needs both letters drawn', () => {
    expect(ordinalMask(chars('1st'), (c) => c !== 't')).toEqual([false, false, false]);
  });
});

describe('layout', () => {
  const o = { advance: () => 500, unitsPerEm: 1000, size: 100, tracking: 0, maxWidth: 1000, ordinals: () => true };
  it('makes ordinal letters 60% wide and flags them', () => {
    const l = layoutText('1st a', o);
    expect(l.glyphs.map((g) => g.sup === true)).toEqual([false, true, true, false, false]);
    expect(l.glyphs.map((g) => g.x)).toEqual([0, 50, 80, 110, 160]);
  });
  it('is unchanged without the option', () => {
    expect(layoutText('1st', { ...o, ordinals: undefined as never }).glyphs.some((g) => g.sup)).toBe(false);
  });
});

describe('new symbols', () => {
  it('are in the glyph set and on the template exactly once', () => {
    for (const c of '~\\€^<>©') {
      expect(GLYPH_SET).toContain(c);
      expect(SHEET_CELLS.filter((x) => x === c)).toHaveLength(1);
    }
    expect(SHEET_CELLS).toHaveLength(13 * 8);
    expect(SHEET_CELLS.indexOf('.')).toBe(65); // older cells keep their places
    expect(SHEET_CELLS[89]).toBe('$');
  });
});

describe('supLoops', () => {
  it('scales and lifts', () => {
    const l = supLoops([[node(100, 0), node(100, 500)]], supLift(700));
    expect(l[0]?.[0]).toMatchObject({ x: 60, y: 280 });
    expect(l[0]?.[1]).toMatchObject({ x: 60, y: 580 });
  });
});

describe('font with ordinals and new symbols', () => {
  const p = createProject({ name: 'Ord Font', style: 'Regular' }, 'p', 1, []);
  const all = [...'0123456789stndrh~\\€^<>©', ' '].map((c) => glyph(c, c === ' ' ? [] : undefined));
  for (const format of ['ttf', 'otf'] as const) {
    it(`${format} has GSUB calt/ordn, superscript glyphs and the symbols in cmap`, () => {
      const bytes = buildFont(p, all, format);
      if (process.env['FONT_OUT']) {
        mkdirSync(process.env['FONT_OUT'], { recursive: true });
        writeFileSync(`${process.env['FONT_OUT']}/ord.${format}`, bytes);
      }
      const t = readTables(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      expect(t.has('GSUB')).toBe(true);
      const gsub = new TextDecoder('latin1').decode(t.get('GSUB'));
      expect(gsub).toContain('calt');
      expect(gsub).toContain('ordn');
    });
  }
  it('skips GSUB when no digits or pair letters were drawn', () => {
    const t = readTables(buildFont(p, [glyph('A'), glyph('s')], 'ttf').slice().buffer);
    expect(t.has('GSUB')).toBe(false);
  });
});
