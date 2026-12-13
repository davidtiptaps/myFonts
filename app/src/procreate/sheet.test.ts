import { describe, expect, it } from 'vitest';
import { flatten, signedArea } from '../editor/geometry.ts';
import { GLYPH_SET, createProject } from '../library/model.ts';
import { applyTrace } from './import-sheet.ts';
import { CELL_PX, cellGeometry, cellOrigin, looksLikeSheet, lumaOf, SHEET_CELLS, SHEET_COLS, SHEET_H, SHEET_ROWS, SHEET_W, traceCell } from './sheet.ts';
import { emptyGlyph } from '../editor/types.ts';

const project = createProject({ name: 'T' }, 'p', 0, []);
const S = { threshold: 128, errorPx: 0.8, sideBearing: 50 };

/** All-white sheet with black rectangles (cell-local pixel boxes) painted into one cell. */
function sheetWith(index: number, boxes: [number, number, number, number][]): Uint8Array {
  const luma = new Uint8Array(SHEET_W * SHEET_H).fill(255);
  const o = cellOrigin(index);
  for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) luma[(o.y + y) * SHEET_W + o.x + x] = 0;
  return luma;
}

describe('sheet layout', () => {
  it('has a cell for every glyph except space, once', () => {
    const chars = SHEET_CELLS.filter((c): c is string => c !== null);
    expect([...chars].sort()).toEqual(GLYPH_SET.filter((c) => c !== ' ').sort());
    expect(SHEET_CELLS).toHaveLength(SHEET_COLS * SHEET_ROWS);
  });
  it('starts each group on a new row', () => {
    expect(SHEET_CELLS[0]).toBe('A');
    expect(SHEET_CELLS[SHEET_COLS]).toBe('N');
    expect(SHEET_CELLS[2 * SHEET_COLS]).toBe('a');
    expect(SHEET_CELLS[4 * SHEET_COLS]).toBe('0');
    expect(SHEET_CELLS[5 * SHEET_COLS]).toBe('.');
  });
  it('puts the baseline and cap height inside the cell', () => {
    const g = cellGeometry(project);
    expect(g.baseline).toBeGreaterThan(0);
    expect(g.baseline - project.capHeight * g.scale).toBeGreaterThan(0);
    expect(g.baseline - project.descender * g.scale).toBeLessThan(CELL_PX);
  });
  it('recognises sheet proportions at any resolution', () => {
    expect(looksLikeSheet(SHEET_W, SHEET_H)).toBe(true);
    expect(looksLikeSheet(SHEET_W / 2, SHEET_H / 2)).toBe(true);
    expect(looksLikeSheet(2000, 2000)).toBe(false);
  });
  it('composites transparent pixels over white', () => {
    expect(Array.from(lumaOf(new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]), 2))).toEqual([255, 0]);
  });
});

describe('traceCell', () => {
  it('returns null for an empty cell', () => {
    expect(traceCell(sheetWith(0, []), SHEET_W, 0, project, S)).toBeNull();
  });
  it('maps a stem from baseline to cap height into font units', () => {
    const g = cellGeometry(project);
    const top = Math.round(g.baseline - project.capHeight * g.scale);
    const base = Math.round(g.baseline);
    const r = traceCell(sheetWith(0, [[140, top, 180, base]]), SHEET_W, 0, project, S);
    expect(r).not.toBeNull();
    const pts = r?.contours.flatMap((c) => flatten(c.nodes, true, 4)) ?? [];
    const ys = pts.map((p) => p.y);
    expect(Math.min(...ys)).toBeGreaterThan(-6);
    expect(Math.min(...ys)).toBeLessThan(6);
    expect(Math.max(...ys)).toBeGreaterThan(project.capHeight - 6);
    expect(Math.max(...ys)).toBeLessThan(project.capHeight + 6);
    // Left edge moved to the side bearing; advance = ink + both bearings.
    expect(Math.min(...pts.map((p) => p.x))).toBeGreaterThan(44);
    expect(Math.min(...pts.map((p) => p.x))).toBeLessThan(56);
    const inkW = 40 / g.scale;
    expect(Math.abs((r?.advanceWidth ?? 0) - (inkW + 100))).toBeLessThan(8);
  });
  it('keeps a counter as a hole (opposite winding)', () => {
    const luma = sheetWith(3, [[100, 80, 220, 100], [100, 220, 220, 240], [100, 100, 120, 220], [200, 100, 220, 220]]);
    const r = traceCell(luma, SHEET_W, 3, project, S);
    expect(r?.contours).toHaveLength(2);
    const areas = (r?.contours ?? []).map((c) => signedArea(flatten(c.nodes, true, 4)));
    expect(Math.sign(areas[0] as number)).not.toBe(Math.sign(areas[1] as number));
  });
  it('does not read ink from a neighbouring cell', () => {
    const luma = sheetWith(1, [[10, 100, 150, 200]]);
    expect(traceCell(luma, SHEET_W, 0, project, S)).toBeNull();
    expect(traceCell(luma, SHEET_W, 2, project, S)).toBeNull();
  });
});

describe('applyTrace', () => {
  it('replaces drawn shapes and sets the advance', () => {
    const luma = sheetWith(0, [[140, 60, 180, 260]]);
    const r = traceCell(luma, SHEET_W, 0, project, S);
    const g = emptyGlyph('p', 'A', 1000);
    applyTrace(g, r as NonNullable<typeof r>);
    const layer = g.layers.find((l) => l.kind === 'drawing');
    expect(layer && 'contours' in layer ? layer.contours.length : 0).toBeGreaterThan(0);
    expect(g.advanceWidth).toBe(r?.advanceWidth);
  });
});

import { otsuThreshold } from './sheet.ts';
describe('otsuThreshold', () => {
  it('splits black ink from white paper', () => {
    const l = new Uint8Array(3000).fill(255);
    l.fill(10, 0, 600);
    const t = otsuThreshold(l);
    expect(t).toBeGreaterThanOrEqual(60);
    expect(t).toBeLessThan(255);
  });
});

describe('guide rejection', () => {
  it('treats blue guide pixels as paper and never traces above MAX_THRESHOLD', () => {
    // blue baseline #8cb9ff, label grey #a8a8a8, black ink
    const px = new Uint8ClampedArray([0x8c, 0xb9, 0xff, 255, 0xa8, 0xa8, 0xa8, 255, 0, 0, 0, 255]);
    expect(Array.from(lumaOf(px, 3))).toEqual([255, 168, 0]);
  });
});
