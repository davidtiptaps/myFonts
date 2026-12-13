import { describe, expect, it } from 'vitest';
import { createProject, duplicateName, formatUpdated, GLYPH_SET, makeId, metricsForUpm, normalizeName, parseUpm, sortProjects, uniqueName } from './model.ts';

describe('GLYPH_SET', () => {
  it('has letters, digits, the 25 punctuation marks and space, with no duplicates', () => {
    expect(GLYPH_SET).toHaveLength(26 + 26 + 10 + 25 + 7 + 1);
    expect(new Set(GLYPH_SET).size).toBe(GLYPH_SET.length);
    expect(GLYPH_SET[0]).toBe('A');
    expect(GLYPH_SET.at(-1)).toBe(' ');
  });
});

describe('names', () => {
  it('normalizes whitespace and length', () => {
    expect(normalizeName('  My   Font \n')).toBe('My Font');
    expect(normalizeName('x'.repeat(100))).toHaveLength(64);
  });
  it('makes names unique, case-insensitively', () => {
    expect(uniqueName('Sans', [])).toBe('Sans');
    expect(uniqueName('Sans', ['sans', 'Sans 2'])).toBe('Sans 3');
  });
  it('names duplicates "Copy", "Copy 2"', () => {
    expect(duplicateName('Sans', ['Sans'])).toBe('Sans Copy');
    expect(duplicateName('Sans Copy', ['Sans', 'Sans Copy'])).toBe('Sans Copy 2');
  });
});

describe('units per em', () => {
  it('accepts integers 16..16384 only', () => {
    expect(parseUpm('1000')).toBe(1000);
    expect(parseUpm(' 2048 ')).toBe(2048);
    expect(parseUpm('15')).toBeNull();
    expect(parseUpm('16385')).toBeNull();
    expect(parseUpm('10.5')).toBeNull();
    expect(parseUpm('')).toBeNull();
  });
  it('derives metrics whose ascender − descender equals the em', () => {
    const m = metricsForUpm(1000);
    expect(m).toEqual({ ascender: 800, descender: -200, capHeight: 700, xHeight: 500 });
    const t = metricsForUpm(2048);
    expect(t.ascender - t.descender).toBe(2048);
  });
});

describe('createProject', () => {
  it('fills defaults and avoids name clashes', () => {
    const p = createProject({ name: '  ' }, 'id1', 5, ['Untitled']);
    expect(p).toMatchObject({ id: 'id1', name: 'Untitled 2', style: 'Regular', unitsPerEm: 1000, glyphCount: 0, createdAt: 5, updatedAt: 5 });
  });
  it('rejects an out-of-range em', () => {
    expect(() => createProject({ name: 'A', unitsPerEm: 4 }, 'x', 0, [])).toThrow(RangeError);
  });
});

describe('sortProjects', () => {
  it('orders newest edit first, then by name', () => {
    const base = createProject({ name: 'x' }, 'x', 0, []);
    const list = [
      { ...base, id: 'a', name: 'B', updatedAt: 1 },
      { ...base, id: 'b', name: 'A', updatedAt: 1 },
      { ...base, id: 'c', name: 'C', updatedAt: 9 },
    ];
    expect(sortProjects(list).map((p) => p.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('formatUpdated', () => {
  const now = new Date(2026, 11, 10, 15, 0).getTime();
  it('uses relative labels', () => {
    expect(formatUpdated(new Date(2026, 11, 9, 9, 0).getTime(), now, 'en-US')).toBe('Yesterday');
    expect(formatUpdated(new Date(2026, 11, 7, 9, 0).getTime(), now, 'en-US')).toBe('Monday');
    expect(formatUpdated(new Date(2026, 10, 1, 9, 0).getTime(), now, 'en-US')).toBe('Nov 1, 2026');
    expect(formatUpdated(new Date(2026, 11, 10, 9, 5).getTime(), now, 'en-US')).toMatch(/^9:05\sAM$/);
  });
});

describe('makeId', () => {
  it('returns distinct ids', () => {
    expect(makeId()).not.toBe(makeId());
  });
});
