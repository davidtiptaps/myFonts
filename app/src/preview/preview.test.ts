import { describe, expect, it } from 'vitest';
import { strokeHit, type InkStroke } from './ink.ts';
import { inkFor, layoutText, previewFileName } from './layout.ts';

// Every glyph is 500 units wide in a 1000 upm font; size 100px → 50px per char.
const opts = { advance: () => 500, unitsPerEm: 1000, size: 100, tracking: 0, maxWidth: 200 };

describe('layoutText', () => {
  it('places glyphs at the running pen position', () => {
    const l = layoutText('abc', opts);
    expect(l.glyphs.map((g) => g.x)).toEqual([0, 50, 100]);
    expect(l.lineCount).toBe(1);
  });
  it('adds tracking after every character', () => {
    const l = layoutText('ab', { ...opts, tracking: 0.1 });
    expect(l.glyphs[1]?.x).toBeCloseTo(60);
  });
  it('wraps at spaces', () => {
    const l = layoutText('abc def', opts); // abc=150, space=50 → 200 fits, def wraps
    expect(l.lineCount).toBe(2);
    expect(l.glyphs.filter((g) => g.line === 1).map((g) => g.char).join('')).toBe('def');
  });
  it('breaks a word wider than the line', () => {
    const l = layoutText('abcdefg', opts); // 4 chars per 200px line
    expect(l.lineCount).toBe(2);
    expect(l.glyphs.filter((g) => g.line === 0)).toHaveLength(4);
  });
  it('honours newlines, including blank lines', () => {
    expect(layoutText('a\n\nb', opts).lineCount).toBe(3);
  });
  it('handles empty text as one line', () => {
    expect(layoutText('', opts)).toEqual({ glyphs: [], lineCount: 1 });
  });
});

describe('helpers', () => {
  it('picks readable ink', () => {
    expect(inkFor('#ffffff')).toBe('#000000');
    expect(inkFor('#000000')).toBe('#ffffff');
    expect(inkFor('#f5ecd7')).toBe('#000000');
  });
  it('builds a safe file name', () => {
    expect(previewFileName('My/Font: Bold')).toBe('My Font Bold Preview.png');
    expect(previewFileName('  ')).toBe('Font Preview.png');
  });
  it('hit-tests strokes for the eraser', () => {
    const s: InkStroke = { color: '#f00', width: 0.01, points: [{ x: 0, y: 0, p: 0.5 }, { x: 1, y: 0, p: 0.5 }] };
    expect(strokeHit(s, 0.5, 0.02, 0.02)).toBe(true);
    expect(strokeHit(s, 0.5, 0.2, 0.02)).toBe(false);
  });
});

describe('layoutText kerning', () => {
  const base = { advance: () => 500, unitsPerEm: 1000, size: 100, tracking: 0, maxWidth: 10_000 };
  it('shifts a glyph by the pair value and leaves others alone', () => {
    const l = layoutText('AVA', { ...base, kern: (a, b) => (a === 'A' && b === 'V' ? -100 : 0) });
    expect(l.glyphs.map((g) => g.x)).toEqual([0, 40, 90]);
  });
  it('does not kern across a line start', () => {
    const l = layoutText('A\nV', { ...base, kern: () => -100 });
    expect(l.glyphs.map((g) => g.x)).toEqual([0, 0]);
  });
});
