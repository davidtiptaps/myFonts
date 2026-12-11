// Layer model. A glyph is a stack of layers, bottom first:
//   drawing layers   – shapes (contours + monoline strokes) that become the font
//   reference layers – an image (photo, scan, SVG, PDF page) to trace over;
//                      never exported, locked by default so it can't be nudged
// Reference images live in the `images` store; a layer only holds the id and
// where the image sits in font units (x, y = bottom-left corner, y up).

import { makeId, type Project } from '../library/model.ts';
import type { Contour, Glyph, Shapes, Stroke } from '../editor/types.ts';

interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1 */
  opacity: number;
}

export interface DrawingLayer extends LayerBase, Shapes {
  kind: 'drawing';
}

export interface ReferenceLayer extends LayerBase {
  kind: 'reference';
  imageId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rotation about the image centre in radians, counter-clockwise (absent = 0). */
  rotation?: number;
}

export type Layer = DrawingLayer | ReferenceLayer;

export function newDrawingLayer(name: string): DrawingLayer {
  return { id: makeId(), kind: 'drawing', name, visible: true, locked: false, opacity: 1, contours: [], strokes: [] };
}

/**
 * New reference layer for an image of `pxW × pxH`: scaled so its height spans
 * descender..ascender, bottom on the descender, centred on the advance width.
 * Drawn at 50% so ink on top stays readable.
 */
export function newReferenceLayer(name: string, imageId: string, pxW: number, pxH: number, project: Project, advanceWidth: number): ReferenceLayer {
  const height = project.ascender - project.descender;
  const width = pxH > 0 ? (pxW / pxH) * height : height;
  return {
    id: makeId(),
    kind: 'reference',
    name,
    visible: true,
    locked: true,
    opacity: 0.5,
    imageId,
    x: Math.round((advanceWidth - width) / 2),
    y: project.descender,
    width: Math.round(width),
    height,
  };
}

export function duplicateLayer(layer: Layer, existingNames: readonly string[]): Layer {
  const copy = structuredClone(layer);
  copy.id = makeId();
  copy.name = copyName(layer.name, existingNames);
  return copy;
}

function copyName(name: string, existing: readonly string[]): string {
  const stem = name.replace(/ Copy(?: \d+)?$/, '');
  const taken = new Set(existing);
  if (!taken.has(`${stem} Copy`)) return `${stem} Copy`;
  for (let i = 2; ; i++) if (!taken.has(`${stem} Copy ${i}`)) return `${stem} Copy ${i}`;
}

/** Next free "Drawing N" name. */
export function nextDrawingName(layers: readonly Layer[]): string {
  const names = new Set(layers.map((l) => l.name));
  for (let i = 1; ; i++) if (!names.has(`Drawing ${i}`)) return `Drawing ${i}`;
}

export const drawingLayers = (g: Pick<Glyph, 'layers'>): DrawingLayer[] => g.layers.filter((l): l is DrawingLayer => l.kind === 'drawing');

/** The shapes that go into the font: every visible drawing layer, merged. */
export function exportShapes(g: Pick<Glyph, 'layers'>): Shapes {
  const layers = drawingLayers(g).filter((l) => l.visible);
  return { contours: layers.flatMap((l) => l.contours), strokes: layers.flatMap((l) => l.strokes) };
}

export function findLayer(g: Pick<Glyph, 'layers'>, id: string): Layer | undefined {
  return g.layers.find((l) => l.id === id);
}

/** Move the layer at `from` to index `to` (both bottom-first). */
export function moveLayer(layers: Layer[], from: number, to: number): void {
  const [l] = layers.splice(from, 1);
  if (l) layers.splice(Math.max(0, Math.min(layers.length, to)), 0, l);
}

/** Glyphs saved before layers existed (v0.4) had contours/strokes at top level. */
interface LegacyGlyph {
  contours?: Contour[];
  strokes?: Stroke[];
}

/** Bring a stored glyph up to the current shape (adds layers when missing). */
export function normalizeGlyph(raw: Glyph & LegacyGlyph): Glyph {
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) {
    const layer = newDrawingLayer('Drawing 1');
    layer.contours = raw.contours ?? [];
    layer.strokes = raw.strokes ?? [];
    raw.layers = [layer];
    raw.activeLayerId = layer.id;
  }
  delete raw.contours;
  delete raw.strokes;
  if (!findLayer(raw, raw.activeLayerId)) raw.activeLayerId = (drawingLayers(raw).at(-1) ?? raw.layers.at(-1))?.id ?? '';
  return raw;
}
