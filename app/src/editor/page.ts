// Glyph editor page: canvas + floating tool bar, undo/redo, previous/next
// glyph, and a menu for width, Mark as Done and Clear. Saves automatically.

import { GLYPH_SET, type Project } from '../library/model.ts';
import { getGlyph, getImage, isQuotaError, putGlyph, putImage } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { icon, type IconName } from '../ui/icons.ts';
import { barButton, type PageHandle, type PageSpec } from '../ui/nav.ts';
import { confirmDestructive, promptText, showAlert, showMenu } from '../ui/overlay.ts';
import { EditorView, type Tool } from './canvas.ts';
import { boundsOf, flatten } from './geometry.ts';
import { BrushTool, EraserTool, MonolineTool, PenTool, SelectTool, type EditorDoc, type Selection } from './tools.ts';
import { openTraceSheet } from './trace-sheet.ts';
import { emptyGlyph, glyphStatus, hasShapes, type Glyph, type Stroke } from './types.ts';
import { makeId } from '../library/model.ts';
import { baseName, loadImage, pickFile, pickPdfPage, prepareImage, type PreparedImage } from '../layers/import.ts';
import { drawingLayers, exportShapes, findLayer, newReferenceLayer, type ReferenceLayer } from '../layers/model.ts';
import { LayerPanel } from '../layers/panel.ts';

type ToolName = 'select' | 'pen' | 'brush' | 'monoline' | 'eraser';
const TOOL_KEY = 'myfonts.tool';
const WIDTH_KEY = 'myfonts.brushWidth';
const CURVE_KEY = 'myfonts.penCurve';
const ROUNDING_KEY = 'myfonts.monolineRounding';
const SAVE_DELAY_MS = 400;
const HISTORY_LIMIT = 100;

/** Window event fired after a glyph is written to storage (detail: the Glyph). */
export const GLYPH_SAVED = 'myfonts:glyph-saved';

export const glyphTitle = (char: string): string => (char === ' ' ? 'Space' : char);

/** Snapshot of the editable parts of a glyph, for undo/redo. */
type Snapshot = Pick<Glyph, 'layers' | 'activeLayerId' | 'advanceWidth'>;
const snapshot = (g: Glyph): Snapshot => structuredClone({ layers: g.layers, activeLayerId: g.activeLayerId, advanceWidth: g.advanceWidth });

export function countDrawn(all: readonly Glyph[]): number {
  return all.filter((g) => hasShapes(g)).length;
}

export function glyphEditorPage(project: Project, startIndex: number): PageSpec {
  let index = startIndex;
  let glyph: Glyph = emptyGlyph(project.id, GLYPH_SET[index] ?? 'A', project.unitsPerEm);
  let handle: PageHandle | null = null;
  let undoStack: Snapshot[] = [];
  let redoStack: Snapshot[] = [];
  let saveTimer = 0;
  let dirty = false;
  // Brush width persists between sessions, as a fraction of the em.
  let widthRatio = Number(localStorage.getItem(WIDTH_KEY)) || 0.08;
  // Pen curve strength (handle length multiplier), persisted.
  const storedCurve = Number(localStorage.getItem(CURVE_KEY));
  let curveStrength = localStorage.getItem(CURVE_KEY) !== null && Number.isFinite(storedCurve) ? storedCurve : 1;
  // Monoline rounding strength (smoothing + fit tolerance multiplier), persisted.
  const storedRounding = Number(localStorage.getItem(ROUNDING_KEY));
  let roundingStrength = localStorage.getItem(ROUNDING_KEY) !== null && Number.isFinite(storedRounding) ? storedRounding : 1;

  const host = h('div', { class: 'editor-stage' });
  const view = new EditorView(host, glyph, project);

  let saveFailed = false;
  const save = async (): Promise<void> => {
    window.clearTimeout(saveTimer);
    if (!dirty) return;
    dirty = false;
    glyph.updatedAt = Date.now();
    const saved = structuredClone(glyph);
    try {
      await putGlyph(saved, countDrawn);
    } catch (err) {
      // Keep the edit pending and tell the user once; the next change or Done retries.
      dirty = true;
      if (!saveFailed) {
        saveFailed = true;
        void showAlert({
          title: isQuotaError(err) ? 'Storage Full' : 'Couldn’t Save',
          message: isQuotaError(err) ? 'This iPad is out of space, so your drawing isn’t saved yet. Free some space, or export a backup.' : 'Your latest changes aren’t saved yet. Keep this screen open and try again.',
          buttons: [{ label: 'OK', value: 'ok', style: 'cancel' }],
        });
      }
      return;
    }
    saveFailed = false;
    window.dispatchEvent(new CustomEvent<Glyph>(GLYPH_SAVED, { detail: saved }));
  };
  const scheduleSave = (): void => {
    dirty = true;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  const roundAll = (g: Glyph): void => {
    for (const list of drawingLayers(g).flatMap((l) => [...l.contours.map((c) => c.nodes), ...l.strokes.map((s) => s.nodes)])) {
      for (const n of list) for (const k of ['x', 'y', 'ix', 'iy', 'ox', 'oy'] as const) n[k] = Math.round(n[k]);
    }
  };

  const doc: EditorDoc = {
    get glyph() {
      return glyph;
    },
    project,
    get curve() {
      return curveStrength;
    },
    get rounding() {
      return roundingStrength;
    },
    get width() {
      return Math.round(project.unitsPerEm * widthRatio);
    },
    /** Active layer when it is a visible, unlocked drawing layer. */
    get shapes() {
      const l = findLayer(glyph, glyph.activeLayerId);
      return l?.kind === 'drawing' && l.visible && !l.locked ? l : null;
    },
    get reference() {
      const l = findLayer(glyph, glyph.activeLayerId);
      return l?.kind === 'reference' && l.visible && !l.locked ? l : null;
    },
    blocked() {
      const l = findLayer(glyph, glyph.activeLayerId);
      const why = !l ? 'Add a drawing layer to draw.' : l.kind === 'reference' ? `“${l.name}” is a reference layer. Choose a drawing layer to draw.` : !l.visible ? `“${l.name}” is hidden. Show it to draw.` : `“${l.name}” is locked. Unlock it to draw.`;
      flash(why);
      if (!layerPanel.open) layerPanel.toggle();
      layersBtn.classList.add('on');
    },
    selection: [],
    editPoints: false,
    moveLayer: false,
    commit(mutate) {
      pushUndo();
      mutate(glyph);
      roundAll(glyph);
      afterChange();
    },
    beginChange() {
      pushUndo();
    },
    changed(final) {
      if (final) afterChange();
      else view.requestDraw();
    },
    selectionChanged() {
      updateChrome();
      view.requestDraw();
    },
  };

  const pushUndo = (): void => {
    undoStack.push(snapshot(glyph));
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
  };
  const restore = (s: Snapshot): void => {
    glyph.layers = s.layers;
    glyph.activeLayerId = s.activeLayerId;
    glyph.advanceWidth = s.advanceWidth;
    doc.selection = [];
    afterChange();
  };
  const undo = (): void => {
    const s = undoStack.pop();
    if (!s) return;
    redoStack.push(snapshot(glyph));
    restore(s);
  };
  const redo = (): void => {
    const s = redoStack.pop();
    if (!s) return;
    undoStack.push(snapshot(glyph));
    restore(s);
  };
  const afterChange = (): void => {
    if (!hasShapes(glyph)) glyph.complete = false;
    scheduleSave();
    void loadImages();
    updateChrome();
    layerPanel.render();
    view.requestDraw();
  };

  /** Decode any reference images the view doesn't have yet. */
  async function loadImages(): Promise<void> {
    for (const l of glyph.layers) {
      if (l.kind !== 'reference' || view.images.has(l.imageId)) continue;
      const blob = await getImage(project.id, l.imageId);
      if (!blob) continue;
      try {
        view.images.set(l.imageId, await loadImage(blob));
        view.requestDraw();
      } catch {
        // Undecodable image: the layer stays empty.
      }
    }
  }

  // ---- transient hint above the canvas
  const flashEl = h('div', { class: 'editor-flash', attrs: { role: 'status' } });
  flashEl.hidden = true;
  let flashTimer = 0;
  function flash(text: string): void {
    flashEl.textContent = text;
    flashEl.hidden = false;
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => {
      flashEl.hidden = true;
    }, 2600);
  }

  // ---- layers
  async function addReference(img: PreparedImage, name: string, unlocked = false): Promise<void> {
    const imageId = makeId();
    await putImage(project.id, imageId, img.blob);
    view.images.set(imageId, await loadImage(img.blob));
    const layer = newReferenceLayer(name, imageId, img.width, img.height, project, glyph.advanceWidth);
    if (unlocked) layer.locked = false;
    doc.commit((g) => {
      // References go to the bottom so ink stays on top.
      g.layers.unshift(layer);
      g.activeLayerId = layer.id;
    });
  }
  const layerPanel = new LayerPanel({
    get glyph() {
      return glyph;
    },
    setActive(id) {
      glyph.activeLayerId = id;
      doc.selection = [];
      scheduleSave();
      updateChrome();
      layerPanel.render();
      view.requestDraw();
    },
    commit: (m) => doc.commit(m),
    beginChange: () => doc.beginChange(),
    changed: (final) => doc.changed(final),
    importImage: () =>
      void (async () => {
        const file = await pickFile('image/png,image/jpeg,image/svg+xml,image/*');
        if (!file) return;
        try {
          await addReference(await prepareImage(file), baseName(file.name));
        } catch (err) {
          flash(err instanceof Error ? err.message : 'This image could not be opened.');
        }
      })(),
    importPdf: () =>
      void (async () => {
        const file = await pickFile('application/pdf,.pdf');
        if (!file) return;
        try {
          await pickPdfPage(file, (img, n) => void addReference(img, `${baseName(file.name)} p.${n}`));
        } catch {
          flash('This PDF could not be opened.');
        }
      })(),
  });

  // ---- tools
  const tools: Record<ToolName, Tool> = {
    select: new SelectTool(doc).bind(view),
    pen: new PenTool(doc).bind(view),
    brush: new BrushTool(doc).bind(view),
    monoline: new MonolineTool(doc).bind(view),
    eraser: new EraserTool(doc),
  };
  const storedTool = localStorage.getItem(TOOL_KEY);
  let current: ToolName = storedTool === 'select' || storedTool === 'pen' || storedTool === 'monoline' || storedTool === 'eraser' ? storedTool : 'brush';
  const setTool = (name: ToolName): void => {
    if (current === 'pen') (tools.pen as PenTool).finish();
    current = name;
    localStorage.setItem(TOOL_KEY, name);
    view.tool = tools[name];
    if (name !== 'select') doc.selection = [];
    doc.editPoints = false;
    doc.moveLayer = false;
    updateChrome();
    view.requestDraw();
  };

  // ---- floating tool bar
  const toolBtn = (name: ToolName, ic: IconName, label: string): HTMLButtonElement =>
    h('button', { class: 'tool-btn', attrs: { 'aria-label': label, title: label }, on: { click: () => setTool(name) } }, icon(ic, 24));
  const toolButtons: Record<ToolName, HTMLButtonElement> = {
    select: toolBtn('select', 'cursor', 'Select'),
    pen: toolBtn('pen', 'penTool', 'Pen'),
    brush: toolBtn('brush', 'brush', 'Brush'),
    monoline: toolBtn('monoline', 'monoline', 'Monoline'),
    eraser: toolBtn('eraser', 'eraser', 'Eraser'),
  };
  const imageBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Add Image', title: 'Add Image' }, on: { click: () => addImage() } }, icon('photo', 24));
  // Stroke width slider. 0..1 maps to a width ratio with a squared curve so thin widths are easy to hit.
  const ratioOf = (v: number): number => Math.round((0.005 + 0.295 * v * v) * 1000) / 1000;
  const posOf = (ratio: number): number => Math.sqrt(Math.max(0, ratio - 0.005) / 0.295);
  const widthSlider = h('input', { class: 'width-slider', attrs: { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': 'Stroke width', value: String(posOf(widthRatio)) } });
  const widthValue = h('span', { class: 'width-value' });
  /** Selected monoline strokes: the slider edits these instead of the default width. */
  const selectedStrokes = (): Stroke[] => {
    const g = doc.shapes;
    return g ? doc.selection.flatMap((s) => (s.kind === 'stroke' && g.strokes[s.index] ? [g.strokes[s.index] as Stroke] : [])) : [];
  };
  const editingStrokes = (): boolean => current === 'select' && selectedStrokes().length > 0;
  widthSlider.addEventListener('input', () => {
    const ratio = ratioOf(Number(widthSlider.value));
    if (editingStrokes()) {
      for (const s of selectedStrokes()) s.width = Math.round(project.unitsPerEm * ratio);
      view.requestDraw();
    } else {
      widthRatio = ratio;
      localStorage.setItem(WIDTH_KEY, String(widthRatio));
    }
    showWidth();
  });
  widthSlider.addEventListener('pointerdown', () => {
    if (editingStrokes()) doc.beginChange();
  });
  widthSlider.addEventListener('change', () => {
    if (editingStrokes()) afterChange();
  });
  const curveSlider = h('input', { class: 'width-slider', attrs: { type: 'range', min: '0', max: '2', step: '0.05', 'aria-label': 'Curve strength', value: String(curveStrength) } });
  const curveValue = h('span', { class: 'width-value', text: `${Math.round(curveStrength * 100)}%` });
  curveSlider.addEventListener('input', () => {
    curveStrength = Number(curveSlider.value);
    localStorage.setItem(CURVE_KEY, String(curveStrength));
    curveValue.textContent = `${Math.round(curveStrength * 100)}%`;
  });
  const roundingSlider = h('input', { class: 'width-slider', attrs: { type: 'range', min: '0', max: '2', step: '0.05', 'aria-label': 'Monoline smoothing', value: String(roundingStrength) } });
  const roundingValue = h('span', { class: 'width-value', text: `${Math.round(roundingStrength * 100)}%` });
  roundingSlider.addEventListener('input', () => {
    roundingStrength = Number(roundingSlider.value);
    localStorage.setItem(ROUNDING_KEY, String(roundingStrength));
    roundingValue.textContent = `${Math.round(roundingStrength * 100)}%`;
  });
  const widthDot = h('span', { class: 'width-dot' });
  /** Dot and number show the real width (font units); the dot is the tip's size on screen. */
  function showWidth(): void {
    const ratio = ratioOf(Number(widthSlider.value));
    widthValue.textContent = String(Math.round(project.unitsPerEm * ratio));
    const px = Math.max(3, Math.min(30, project.unitsPerEm * ratio * view.scale));
    widthDot.style.width = widthDot.style.height = `${px}px`;
  }
  // Tool settings popover (above the toolbar): Thickness always; Curve for Pen; Smoothing for Monoline.
  const settingRow = (label: string, ...rest: (HTMLElement | null)[]): HTMLElement =>
    h('div', { class: 'tool-setting-row' }, h('span', { class: 'width-label', text: label }), ...rest.filter((x): x is HTMLElement => x !== null));
  const widthRow = settingRow('Thickness', widthDot, widthSlider, widthValue);
  const curveRow = settingRow('Curve', curveSlider, curveValue);
  const roundingRow = settingRow('Smoothing', roundingSlider, roundingValue);
  const settingsPop = h('div', { class: 'tool-settings' }, widthRow, curveRow, roundingRow);
  settingsPop.hidden = true;
  const settingsBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Tool Settings', title: 'Tool settings' }, on: { click: () => {
    settingsPop.hidden = !settingsPop.hidden;
    settingsBtn.classList.toggle('active', !settingsPop.hidden);
  } } }, icon('sliders', 22));
  const moveLayerBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Move Layer', title: 'Move whole layer' }, on: { click: () => {
    doc.moveLayer = !doc.moveLayer;
    if (doc.moveLayer) {
      doc.editPoints = false;
      doc.selection = [];
      flash('Drag anywhere to move the whole layer.');
    }
    updateChrome();
    view.requestDraw();
  } } }, icon('move', 22));
  const editPointsBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Edit Points', title: 'Edit Points' }, on: { click: () => {
    doc.editPoints = !doc.editPoints;
    if (doc.editPoints) doc.moveLayer = false;
    updateChrome();
    view.requestDraw();
  } } }, icon('nodes', 22));
  const deleteBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Delete Shape', title: 'Delete Shape' }, on: { click: () => deleteSelection() } }, icon('trash', 22));
  const prevBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Previous Glyph' }, on: { click: () => void go(-1) } }, icon('chevronLeft', 22));
  const nextBtn = h('button', { class: 'tool-btn', attrs: { 'aria-label': 'Next Glyph' }, on: { click: () => void go(1) } }, icon('chevronRight', 22));
  const pencilHint = h('div', { class: 'editor-hint', text: 'Draw with Apple Pencil. Use fingers to pan and pinch to zoom.' });
  const toolbar = h(
    'div',
    { class: 'tool-bar' },
    prevBtn,
    h('div', { class: 'tool-group' }, toolButtons.select, toolButtons.pen, toolButtons.brush, toolButtons.monoline, toolButtons.eraser, imageBtn),
    settingsBtn,
    moveLayerBtn,
    editPointsBtn,
    deleteBtn,
    nextBtn,
  );
  const content = h('div', { class: 'editor' }, host, toolbar, settingsPop, pencilHint, flashEl, layerPanel.el);
  const layersBtn = barButton(icon('layers', 24), 'Layers', () => {
    layerPanel.toggle();
    layersBtn.classList.toggle('on', layerPanel.open);
  });

  const undoBtn = barButton(icon('undo', 22), 'Undo', () => undo());
  const redoBtn = barButton(icon('redo', 22), 'Redo', () => redo());
  const doneBtn = barButton(icon('checkCircle', 24), 'Mark as Done', () => toggleComplete());
  const moreBtn = barButton(icon('ellipsis', 24), 'Glyph actions', (btn) =>
    showMenu(btn, [
      { label: 'Set Width…', icon: 'pencil', action: () => void setWidth() },
      { label: 'Fit Width to Drawing', icon: 'duplicate', action: () => fitWidth() },
      { label: 'Trace Image to Outline…', icon: 'photo', action: () => traceToOutline() },
      { label: 'Clear Layer', icon: 'trash', destructive: true, action: () => void clear() },
    ]),
  );

  function updateChrome(): void {
    for (const [name, btn] of Object.entries(toolButtons)) btn.classList.toggle('active', name === current);
    if (current !== 'select') {
      doc.editPoints = false;
      doc.moveLayer = false;
    }
    moveLayerBtn.disabled = current !== 'select';
    moveLayerBtn.classList.toggle('active', doc.moveLayer);
    const strokes = current === 'select' ? selectedStrokes() : [];
    // The bar never changes size (buttons would jump under the finger): unavailable controls are dimmed.
    widthSlider.disabled = false;
    curveRow.hidden = current !== 'pen';
    roundingRow.hidden = current !== 'monoline';
    const shown = strokes[0] ? strokes[0].width / project.unitsPerEm : widthRatio;
    widthSlider.value = String(posOf(shown));
    showWidth();
    editPointsBtn.disabled = !(current === 'select' && doc.selection.length === 1);
    editPointsBtn.classList.toggle('active', doc.editPoints);
    deleteBtn.disabled = doc.selection.length === 0;
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
    const status = glyphStatus(glyph);
    doneBtn.classList.toggle('on', status === 'complete');
    doneBtn.setAttribute('aria-label', status === 'complete' ? 'Mark as Not Done' : 'Mark as Done');
    doneBtn.disabled = !hasShapes(glyph) && glyph.char !== ' ';
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === GLYPH_SET.length - 1;
    pencilHint.hidden = view.pencilDetected;
  }

  function deleteSelection(): void {
    const sel = [...doc.selection];
    if (!sel.length) return;
    const g = doc.shapes;
    doc.selection = [];
    if (!g) return;
    doc.commit(() => {
      g.contours = g.contours.filter((_, i) => !sel.some((s) => s.kind === 'contour' && s.index === i));
      g.strokes = g.strokes.filter((_, i) => !sel.some((s) => s.kind === 'stroke' && s.index === i));
    });
  }

  function toggleComplete(): void {
    glyph.complete = !glyph.complete;
    scheduleSave();
    updateChrome();
  }

  async function setWidth(): Promise<void> {
    const v = await promptText('Advance Width', String(glyph.advanceWidth), 'Set', `In font units (em = ${project.unitsPerEm}).`);
    if (v === null) return;
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < 0 || n > project.unitsPerEm * 4) return;
    doc.commit((g) => {
      g.advanceWidth = n;
    });
  }

  /** Side bearings of 5% em on each side; the drawing is shifted so its left edge sits at the bearing. */
  function fitWidth(): void {
    const ink = exportShapes(glyph);
    const pts = [...ink.contours.flatMap((c) => flatten(c.nodes, true, 8))];
    const strokePts = ink.strokes.flatMap((s) => flatten(s.nodes, false, 8).flatMap((p) => [{ x: p.x - s.width / 2, y: p.y }, { x: p.x + s.width / 2, y: p.y }]));
    const b = boundsOf([...pts, ...strokePts]);
    if (!b) return;
    const lsb = Math.round(project.unitsPerEm * 0.05);
    const dx = Math.round(lsb - b.minX);
    doc.commit((g) => {
      for (const list of drawingLayers(g).flatMap((l) => [...l.contours.map((c) => c.nodes), ...l.strokes.map((s) => s.nodes)])) {
        for (const n of list) {
          n.x += dx;
          n.ix += dx;
          n.ox += dx;
        }
      }
      g.advanceWidth = Math.round(b.maxX - b.minX + lsb * 2);
    });
    view.fit();
  }

  /** Clear the active drawing layer's shapes. */
  async function clear(): Promise<void> {
    const layer = doc.shapes;
    if (!layer) {
      doc.blocked();
      return;
    }
    if (!layer.contours.length && !layer.strokes.length) return;
    if (!(await confirmDestructive(`Clear “${layer.name}”?`, 'All shapes on this layer will be removed. You can undo this.', 'Clear'))) return;
    doc.selection = [];
    doc.commit(() => {
      layer.contours = [];
      layer.strokes = [];
    });
  }

  /** Add Image: keep the whole picture as a reference layer you can move, resize and fade. */
  async function addImage(): Promise<void> {
    if (current === 'pen') (tools.pen as PenTool).finish();
    const file = await pickFile('image/png,image/jpeg,image/svg+xml,image/*');
    if (!file) return;
    try {
      await addReference(await prepareImage(file), baseName(file.name), true);
      setTool('select');
      if (!layerPanel.open) layerPanel.toggle();
      layersBtn.classList.toggle('on', layerPanel.open);
      flash('Drag the image to move it, drag a corner to resize. Opacity is in Layers. Pick a drawing layer to draw over it.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'This image could not be opened.');
    }
  }

  /** Optional: vectorize the active (or first) reference image into the drawing layer, where it sits. */
  function traceToOutline(): void {
    if (current === 'pen') (tools.pen as PenTool).finish();
    const active = findLayer(glyph, glyph.activeLayerId);
    const ref = active?.kind === 'reference' ? active : glyph.layers.find((l): l is ReferenceLayer => l.kind === 'reference');
    const img = ref ? view.images.get(ref.imageId) : undefined;
    if (!ref || !img) {
      flash('Add an image first (the picture button), then trace it.');
      return;
    }
    const target = doc.shapes ?? drawingLayers(glyph).find((l) => l.visible && !l.locked);
    if (!target) {
      doc.blocked();
      return;
    }
    openTraceSheet(img, ref, (contours) => {
      doc.commit(() => {
        target.contours.push(...contours);
        glyph.activeLayerId = target.id;
        doc.selection = [];
      });
      setTool('select');
    });
  }

  async function load(i: number): Promise<void> {
    index = i;
    const char = GLYPH_SET[i] ?? 'A';
    glyph = (await getGlyph(project.id, char)) ?? emptyGlyph(project.id, char, project.unitsPerEm);
    view.glyph = glyph;
    void loadImages();
    layerPanel.render();
    undoStack = [];
    redoStack = [];
    doc.selection = [];
    handle?.setTitle(glyphTitle(char));
    view.fit();
    updateChrome();
  }

  async function go(delta: number): Promise<void> {
    const next = index + delta;
    if (next < 0 || next >= GLYPH_SET.length) return;
    if (current === 'pen') (tools.pen as PenTool).finish();
    await save();
    await load(next);
  }

  // Keyboard shortcuts for a hardware keyboard on iPad.
  const onKey = (e: KeyboardEvent): void => {
    if (document.getElementById('overlay')?.childElementCount) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && doc.selection.length) deleteSelection();
    else if (e.key === 'Enter' && current === 'pen') (tools.pen as PenTool).finish();
    else if (!mod && (e.key === 'v' || e.key === 'p' || e.key === 'b' || e.key === 'm' || e.key === 'e')) setTool(({ v: 'select', p: 'pen', b: 'brush', m: 'monoline', e: 'eraser' } as const)[e.key]);
  };
  document.addEventListener('keydown', onKey);
  // Save when the app goes to the background; iOS may kill it without warning.
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void save();
  };
  document.addEventListener('visibilitychange', onHide);

  view.tool = tools[current];
  updateChrome();
  const pointerSeen = (): void => updateChrome();
  host.addEventListener('pointerdown', pointerSeen);

  return {
    title: glyphTitle(GLYPH_SET[index] ?? 'A'),
    content,
    fullBleed: true,
    trailing: [undoBtn, redoBtn, layersBtn, doneBtn, moreBtn],
    onMount: (hd) => {
      handle = hd;
      void load(index);
    },
    onDestroy: () => {
      if (current === 'pen') (tools.pen as PenTool).finish();
      void save();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      view.destroy();
    },
  };
}

export type { Selection };
