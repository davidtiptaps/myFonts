import { describe, expect, it } from 'vitest';
import { createProject } from '../library/model.ts';
import { emptyGlyph, hasShapes, node, type Glyph } from '../editor/types.ts';
import { duplicateLayer, exportShapes, moveLayer, newDrawingLayer, newReferenceLayer, nextDrawingName, normalizeGlyph } from './model.ts';

const square = { nodes: [node(0, 0), node(10, 0), node(10, 10), node(0, 10)] };

describe('layers', () => {
  it('migrates v0.4 glyphs (top-level shapes) into one drawing layer', () => {
    const legacy = { projectId: 'p', char: 'A', advanceWidth: 600, contours: [square], strokes: [], complete: false, updatedAt: 1 } as unknown as Glyph;
    const g = normalizeGlyph(legacy);
    expect(g.layers).toHaveLength(1);
    expect(g.layers[0]?.kind).toBe('drawing');
    expect(g.activeLayerId).toBe(g.layers[0]?.id);
    expect('contours' in g).toBe(false);
    expect(hasShapes(g)).toBe(true);
  });

  it('exports only visible drawing layers', () => {
    const g = emptyGlyph('p', 'A', 1000);
    const a = g.layers[0];
    const b = newDrawingLayer('Drawing 2');
    if (a?.kind === 'drawing') a.contours.push(square);
    b.contours.push(square, square);
    b.visible = false;
    g.layers.push(b);
    expect(exportShapes(g).contours).toHaveLength(1);
  });

  it('places references on the em, locked and half transparent', () => {
    const project = createProject({ name: 'X' }, 'p', 0, []);
    const r = newReferenceLayer('Scan', 'img', 200, 100, project, 600);
    expect(r).toMatchObject({ locked: true, opacity: 0.5, y: -200, height: 1000, width: 2000, x: -700 });
  });

  it('reorders, names and duplicates', () => {
    const layers = [newDrawingLayer('Drawing 1'), newDrawingLayer('Drawing 2'), newDrawingLayer('Drawing 3')];
    moveLayer(layers, 0, 2);
    expect(layers.map((l) => l.name)).toEqual(['Drawing 2', 'Drawing 3', 'Drawing 1']);
    expect(nextDrawingName(layers)).toBe('Drawing 4');
    const copy = duplicateLayer(layers[0] as (typeof layers)[0], ['Drawing 2', 'Drawing 2 Copy']);
    expect(copy.name).toBe('Drawing 2 Copy 2');
    expect(copy.id).not.toBe(layers[0]?.id);
  });
});
