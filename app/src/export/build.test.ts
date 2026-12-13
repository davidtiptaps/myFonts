import { mkdirSync, writeFileSync } from 'node:fs';
import opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { node, type Glyph, type PathNode } from '../editor/types.ts';
import { newDrawingLayer } from '../layers/model.ts';
import { createProject, withKern } from '../library/model.ts';
import { buildFont, exportFileName, glyphName } from './build.ts';
import { checksum } from './sfnt.ts';

function curvyNodes(x: number): PathNode[] {
  // A rounded blob with real cubic handles.
  const c = (px: number, py: number, ix: number, iy: number, ox: number, oy: number): PathNode => ({ x: px, y: py, ix, iy, ox, oy, smooth: true });
  return [c(x, 0, x - 100, 0, x + 100, 0), c(x + 300, 300, x + 300, 100, x + 300, 500), c(x, 600, x + 100, 600, x - 100, 600), c(x - 300, 300, x - 300, 500, x - 300, 100)];
}

function glyph(projectId: string, char: string, loops: PathNode[][], advance = 600): Glyph {
  const layer = newDrawingLayer('Drawing 1');
  layer.contours = loops.map((nodes) => ({ nodes }));
  return { projectId, char, advanceWidth: advance, layers: [layer], activeLayerId: layer.id, complete: true, updatedAt: 1 };
}

const square = (x: number, y: number, s: number): PathNode[] => [node(x, y), node(x + s, y), node(x + s, y + s), node(x, y + s)];

function fixture() {
  const p = createProject({ name: 'Test Font', style: 'Regular' }, 'p1', 1_700_000_000_000, []);
  p.meta = { copyright: '© 2026 Test', designer: 'Tester', version: '1.5' };
  p.kerning = withKern(withKern([], 'A', 'V', -80), 'V', 'A', -60);
  const glyphs = [
    glyph('p1', 'A', [curvyNodes(350), square(250, 200, 100).reverse()]),
    glyph('p1', 'V', [square(50, 0, 500)]),
    glyph('p1', ' ', [], 250),
    glyph('p1', 'B', []), // empty: skipped
  ];
  return { p, glyphs };
}

describe('buildFont', () => {
  for (const format of ['ttf', 'otf'] as const) {
    it(`writes a parseable ${format} with metadata and kerning`, () => {
      const { p, glyphs } = fixture();
      const bytes = buildFont(p, glyphs, format);
      // Whole-file checksum rule.
      expect(checksum(bytes)).toBe(0xb1b0afba);
      if (process.env['FONT_OUT']) {
        mkdirSync(process.env['FONT_OUT'], { recursive: true });
        writeFileSync(`${process.env['FONT_OUT']}/test.${format}`, bytes);
      }
      const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      expect(font.unitsPerEm).toBe(1000);
      expect(font.glyphs.length).toBe(5); // .notdef, A, V, space, nbsp
      expect((font.names as any).windows?.fontFamily?.en).toBe('Test Font');
      expect((font.names as any).windows?.designer?.en).toBe('Tester');
      expect(font.outlinesFormat).toBe(format === 'ttf' ? 'truetype' : 'cff');
      const a = font.charToGlyph('A');
      const v = font.charToGlyph('V');
      expect(a.advanceWidth).toBe(600);
      expect(a.path.commands.length).toBeGreaterThan(4);
      expect(font.getKerningValue(a, v)).toBe(-80);
      expect(font.getKerningValue(v, a)).toBe(-60);
      expect(font.getKerningValue(a, a)).toBe(0);
      expect(font.hasChar('B')).toBe(false);
    });
  }

  for (const format of ['ttf', 'otf'] as const) {
    it(`always maps space and nbsp to empty glyphs with an advance (${format}), even if never drawn`, () => {
      const { p } = fixture();
      const bytes = buildFont(p, [glyph('p1', 'A', [square(50, 0, 500)])], format); // no space record at all
      const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      for (const ch of [' ', '\u00a0']) {
        const g = font.charToGlyph(ch);
        expect(g.index).not.toBe(0); // not .notdef
        expect(g.path.commands.length).toBe(0); // zero contours
        expect(g.advanceWidth).toBe(250); // 0.25 em default
      }
    });
  }

  it('refuses to export a font with no drawn glyphs', () => {
    const { p } = fixture();
    expect(() => buildFont(p, [], 'ttf')).toThrow();
  });

  it('names files and glyphs safely', () => {
    const { p } = fixture();
    expect(exportFileName({ ...p, name: 'My/Font:1' }, 'otf')).toBe('My Font 1 Regular.otf');
    expect(glyphName('5')).toBe('five');
    expect(glyphName('$')).toBe('dollar');
  });
});
