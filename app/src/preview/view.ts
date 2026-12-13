// Typing preview page: type text and see it set in the current font, adjust size,
// line spacing, tracking and background, annotate with Apple Pencil on a separate
// ink layer, and export a PNG screenshot (text + annotations) via the share sheet.

import { exportShapes } from '../layers/model.ts';
import { kernMap, type Project } from '../library/model.ts';
import { drawInk } from '../editor/render.ts';
import type { Glyph, Shapes } from '../editor/types.ts';
import { listGlyphs } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { section } from '../ui/list.ts';
import { barButton, type PageSpec } from '../ui/nav.ts';
import { showAlert } from '../ui/overlay.ts';
import { openColorPicker } from './color-picker.ts';
import { PRESET_COLORS, isHex, pushRecent } from './color.ts';
import { buildPdf, buildSvg, type VectorPage } from './vector.ts';
import { drawInkStrokes, strokeHit, type InkStroke } from './ink.ts';
import { SUP_LETTERS, SUP_SCALE, supLift } from '../export/ordinals.ts';
import { inkFor, layoutText, previewFileName, type TextLayout } from './layout.ts';

interface PreviewState {
  text: string;
  /** Em height, px. */
  size: number;
  /** Line height as a multiple of `size`. */
  spacing: number;
  /** Extra space after each character, fraction of the em. */
  tracking: number;
  bg: string;
  /** Letter colour `#rrggbb`; '' = automatic (black or white for contrast with the background). */
  ink: string;
}

const DEFAULTS: PreviewState = { text: 'The quick brown fox jumps over the lazy dog.\n0123456789  Hamburgefonstiv', size: 64, spacing: 1.3, tracking: 0, bg: '#ffffff', ink: '' };
const BACKGROUNDS = ['#ffffff', '#f5ecd7', '#d8d8dc', '#1c1c1e', '#000000'];
const PEN_COLORS = ['#ff3b30', '#0a84ff', '#34c759'];
const RECENTS_KEY = 'myfonts.colors';
const EXPORT_SCALE = 2;
const PENCIL_WIDTH = 0.004; // fraction of stage width
const ERASER_RADIUS = 0.018;

const storageKey = (p: Project): string => `myfonts.preview.${p.id}`;

function loadState(p: Project): PreviewState {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(p)) ?? '{}') as Partial<PreviewState>;
    return {
      text: typeof raw.text === 'string' ? raw.text : DEFAULTS.text,
      size: clamp(raw.size, 16, 220, DEFAULTS.size),
      spacing: clamp(raw.spacing, 0.8, 2.5, DEFAULTS.spacing),
      tracking: clamp(raw.tracking, -0.15, 0.6, DEFAULTS.tracking),
      ink: isHex(raw.ink) ? raw.ink.toLowerCase() : '',
      bg: typeof raw.bg === 'string' && /^#[0-9a-f]{6}$/i.test(raw.bg) ? raw.bg : DEFAULTS.bg,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function clamp(v: unknown, lo: number, hi: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

export function previewPage(project: Project): PageSpec {
  const state = loadState(project);
  const glyphs = new Map<string, Shapes & { advance: number }>();
  let strokes: InkStroke[] = [];
  const history: InkStroke[][] = [];
  let annotate = false;
  let tool: 'pen' | 'eraser' = 'pen';
  let penColor = PEN_COLORS[0] as string;
  let penSeen = false;
  let layout: TextLayout = { glyphs: [], lineCount: 1 };
  let stageW = 0;
  let stageH = 0;
  let paneH = 0;

  const textCanvas = h('canvas', { class: 'pv-canvas' });
  const inkCanvas = h('canvas', { class: 'pv-canvas pv-ink' });
  const stage = h('div', { class: 'pv-stage' }, textCanvas, inkCanvas);
  // The pane has a FIXED size (set by CSS from the screen); the stage inside grows with the text and the pane
  // scrolls. Slider drags therefore never move the controls.
  const pane = h('div', { class: 'pv-pane' }, stage);

  // ------------------------------------------------------------ layout & drawing

  const kerns = kernMap(project.kerning);
  const fallbackAdvance = (c: string): number => project.unitsPerEm * (c === ' ' ? 0.25 : 0.6);
  const advance = (c: string): number => glyphs.get(c)?.advance ?? fallbackAdvance(c);
  const pad = (): number => Math.max(16, state.size * 0.4);
  /** Letters with a drawn glyph get an automatic superscript variant, as in the exported font. */
  const hasInk = (c: string): boolean => {
    const g = glyphs.get(c);
    return (SUP_LETTERS as readonly string[]).includes(c) && !!g && (g.contours.length > 0 || g.strokes.length > 0);
  };
  const lift = (): number => supLift(project.capHeight);

  function relayout(): void {
    if (stageW <= 0) return;
    layout = layoutText(state.text, { advance, unitsPerEm: project.unitsPerEm, size: state.size, tracking: state.tracking, maxWidth: stageW - pad() * 2, kern: (l, r) => kerns.get(l + r) ?? 0, ordinals: hasInk });
    stageH = Math.max(220, paneH, Math.ceil(pad() * 2 + layout.lineCount * state.size * state.spacing));
    stage.style.height = `${stageH}px`;
    paintText();
    paintInk();
  }

  const letterInk = (): string => state.ink || inkFor(state.bg);

  /** Background + text at `scale` device pixels per CSS pixel. */
  function drawText(ctx: CanvasRenderingContext2D, scale: number): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = state.bg;
    ctx.fillRect(0, 0, stageW * scale, stageH * scale);
    const ink = letterInk();
    const em = project.ascender - project.descender;
    const lineH = state.size * state.spacing;
    const k = state.size / project.unitsPerEm; // font units → px
    // Half-leading: centre the ascender..descender box inside each line.
    const firstBaseline = pad() + (lineH - em * k) / 2 + project.ascender * k;
    for (const g of layout.glyphs) {
      const shapes = glyphs.get(g.char);
      if (!shapes || (shapes.contours.length === 0 && shapes.strokes.length === 0)) continue;
      const s = k * scale * (g.sup ? SUP_SCALE : 1);
      // Font units are y-up: flip y; origin = pen position on the baseline (raised for automatic ordinals).
      ctx.setTransform(s, 0, 0, -s, (pad() + g.x) * scale, (firstBaseline + g.line * lineH - (g.sup ? lift() * k : 0)) * scale);
      drawInk(ctx, shapes, ink);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function size(canvas: HTMLCanvasElement, dpr: number): CanvasRenderingContext2D | null {
    canvas.width = Math.round(stageW * dpr);
    canvas.height = Math.round(stageH * dpr);
    canvas.style.width = `${stageW}px`;
    canvas.style.height = `${stageH}px`;
    return canvas.getContext('2d');
  }

  const dpr = (): number => Math.min(3, window.devicePixelRatio || 1);

  function paintText(): void {
    const ctx = size(textCanvas, dpr());
    if (ctx) drawText(ctx, dpr());
  }

  function paintInk(): void {
    const ctx = size(inkCanvas, dpr());
    if (!ctx) return;
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    drawInkStrokes(ctx, strokes, stageW);
    if (current) drawInkStrokes(ctx, [current], stageW);
  }

  // ------------------------------------------------------------ Pencil annotation

  let current: InkStroke | null = null;
  let activeId = -1;
  let erased = false;

  const norm = (e: PointerEvent): { x: number; y: number } => {
    const r = inkCanvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / stageW, y: (e.clientY - r.top) / stageW };
  };

  function pushHistory(): void {
    history.push([...strokes]);
    if (history.length > 100) history.shift();
    syncButtons();
  }

  function eraseAt(x: number, y: number): void {
    const kept = strokes.filter((s) => !strokeHit(s, x, y, ERASER_RADIUS));
    if (kept.length === strokes.length) return;
    if (!erased) pushHistory();
    erased = true;
    strokes = kept;
    paintInk();
  }

  inkCanvas.addEventListener('pointerdown', (e) => {
    if (!annotate) return;
    if (e.pointerType === 'pen') penSeen = true;
    // Pencil rule: once a pen has been seen, fingers never draw; touches during a stroke are ignored.
    if ((e.pointerType === 'touch' && penSeen) || activeId !== -1) return;
    e.preventDefault();
    activeId = e.pointerId;
    try {
      inkCanvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture is best-effort (synthetic or already-ended pointers can throw).
    }
    const p = norm(e);
    if (tool === 'eraser') {
      erased = false;
      eraseAt(p.x, p.y);
    } else {
      current = { color: penColor, width: PENCIL_WIDTH, points: [{ ...p, p: pressure(e) }] };
      paintInk();
    }
  });

  inkCanvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activeId) return;
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of events.length > 0 ? events : [e]) {
      const p = norm(ev);
      if (tool === 'eraser') eraseAt(p.x, p.y);
      else current?.points.push({ ...p, p: pressure(ev) });
    }
    if (tool === 'pen') paintInk();
  });

  const endStroke = (e: PointerEvent): void => {
    if (e.pointerId !== activeId) return;
    activeId = -1;
    if (current) {
      pushHistory();
      strokes = [...strokes, current];
      current = null;
      paintInk();
    }
    syncButtons();
  };
  inkCanvas.addEventListener('pointerup', endStroke);
  inkCanvas.addEventListener('pointercancel', endStroke);

  function pressure(e: PointerEvent): number {
    // Pen: real pressure (0 on some tilt-only samples → treat as light). Mouse/finger: constant.
    return e.pointerType === 'pen' ? Math.min(1, Math.max(0.1, e.pressure)) : 0.5;
  }

  function undo(): void {
    const prev = history.pop();
    if (!prev) return;
    strokes = prev;
    paintInk();
    syncButtons();
  }

  function clearInk(): void {
    if (strokes.length === 0) return;
    pushHistory();
    strokes = [];
    paintInk();
    syncButtons();
  }

  // ------------------------------------------------------------ controls

  const annotateBtn = h('button', { class: 'pv-btn', on: { click: () => setAnnotate(!annotate) } }, icon('pencil', 20), h('span', { text: 'Annotate' }));
  const penBtn = h('button', { class: 'pv-btn pv-icon', attrs: { 'aria-label': 'Pencil' }, on: { click: () => setTool('pen') } }, icon('brush', 20));
  const eraserBtn = h('button', { class: 'pv-btn pv-icon', attrs: { 'aria-label': 'Eraser' }, on: { click: () => setTool('eraser') } }, icon('xmark', 20));
  const colorBtns = PEN_COLORS.map((c) =>
    h('button', { class: 'pv-swatch', attrs: { 'aria-label': `Ink ${c}` }, on: { click: () => { penColor = c; setTool('pen'); } } }, h('span', { attrs: { style: `background:${c}` } })),
  );
  const undoBtn = h('button', { class: 'pv-btn pv-icon', attrs: { 'aria-label': 'Undo annotation' }, on: { click: () => undo() } }, icon('undo', 20));
  const clearBtn = h('button', { class: 'pv-btn', on: { click: () => clearInk() } }, h('span', { text: 'Clear' }));
  const inkTools = h('div', { class: 'pv-tools' }, penBtn, eraserBtn, ...colorBtns, undoBtn, clearBtn);

  function setAnnotate(on: boolean): void {
    annotate = on;
    syncButtons();
  }
  function setTool(t: 'pen' | 'eraser'): void {
    tool = t;
    setAnnotate(true);
  }
  function syncButtons(): void {
    annotateBtn.classList.toggle('on', annotate);
    inkCanvas.classList.toggle('active', annotate);
    inkTools.hidden = !annotate;
    penBtn.classList.toggle('on', tool === 'pen');
    eraserBtn.classList.toggle('on', tool === 'eraser');
    colorBtns.forEach((b, i) => b.classList.toggle('on', tool === 'pen' && PEN_COLORS[i] === penColor));
    undoBtn.disabled = history.length === 0;
    clearBtn.disabled = strokes.length === 0;
  }

  const save = (): void => localStorage.setItem(storageKey(project), JSON.stringify(state));
  const changed = (): void => {
    save();
    relayout();
  };

  const textArea = h('textarea', { class: 'pv-text', attrs: { rows: '2', 'aria-label': 'Preview text', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' } });
  textArea.value = state.text;
  textArea.addEventListener('input', () => {
    state.text = textArea.value;
    changed();
  });

  function slider(label: string, key: 'size' | 'spacing' | 'tracking', min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement {
    const detail = h('span', { class: 'row-detail pv-value', text: fmt(state[key]) });
    const input = h('input', { class: 'pv-range', attrs: { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label } });
    input.value = String(state[key]);
    input.addEventListener('input', () => {
      state[key] = Number(input.value);
      detail.textContent = fmt(state[key]);
      changed();
    });
    return h('label', { class: 'row' }, h('span', { class: 'row-label fixed', text: label }), input, detail);
  }

  // Both colour rows share one shape: presets, the disc picker button, then the native iOS picker button.
  const isPreset = (list: readonly string[], c: string): boolean => list.includes(c);
  const nativeBtn = (label: string, onInput: (c: string) => void): { el: HTMLElement; input: HTMLInputElement } => {
    const input = h('input', { attrs: { type: 'color', 'aria-label': label } });
    input.addEventListener('input', () => onInput(input.value));
    return { el: h('label', { class: 'pv-bg pv-native' }, input), input };
  };

  const bgButtons = BACKGROUNDS.map((c) =>
    h('button', { class: 'pv-bg', attrs: { 'aria-label': `Background ${c}`, style: `background:${c}` }, on: { click: () => setBg(c) } }),
  );
  const bgDisc = h('button', { class: 'pv-bg pv-disc', attrs: { 'aria-label': 'Background color wheel' }, on: { click: () => openBgPicker() } });
  const bgNative = nativeBtn('Background color picker', (c) => setBg(c));
  function setBg(c: string): void {
    state.bg = c.toLowerCase();
    bgNative.input.value = state.bg;
    bgButtons.forEach((b, i) => b.classList.toggle('on', BACKGROUNDS[i] === state.bg));
    const custom = !isPreset(BACKGROUNDS, state.bg);
    bgDisc.classList.toggle('on', custom);
    bgNative.el.classList.toggle('on', custom);
    bgDisc.style.setProperty('--dot', custom ? state.bg : 'transparent');
    bgNative.el.style.setProperty('--dot', custom ? state.bg : 'transparent');
    changed();
  }
  function openBgPicker(): void {
    openColorPicker({
      value: state.bg,
      recents: loadRecents(),
      onChange: (c) => {
        state.bg = c.toLowerCase();
        changed();
      },
      onDone: (c) => setBg(c),
    });
  }

  // Letter colour: Auto (contrast), the four presets, and a disc picker with recent colours.
  const loadRecents = (): string[] => {
    try {
      const r = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]') as unknown;
      return Array.isArray(r) ? r.filter(isHex).slice(0, 8) : [];
    } catch {
      return [];
    }
  };
  const autoBtn = h('button', { class: 'pv-bg pv-auto', attrs: { 'aria-label': 'Automatic letter color' }, on: { click: () => setInk('') } });
  const inkBtns = PRESET_COLORS.map((c) =>
    h('button', { class: 'pv-bg', attrs: { 'aria-label': `Letter color ${c}`, style: `background:${c}` }, on: { click: () => setInk(c) } }),
  );
  const discBtn = h('button', { class: 'pv-bg pv-disc', attrs: { 'aria-label': 'Custom letter color' }, on: { click: () => openPicker() } });
  const inkNative = nativeBtn('Letter color picker', (c) => setInk(c, true));
  function setInk(c: string, remember = false): void {
    state.ink = c.toLowerCase();
    if (remember && c) localStorage.setItem(RECENTS_KEY, JSON.stringify(pushRecent(loadRecents(), c)));
    autoBtn.classList.toggle('on', !state.ink);
    inkBtns.forEach((b, i) => b.classList.toggle('on', PRESET_COLORS[i] === state.ink));
    const custom = !!state.ink && !isPreset(PRESET_COLORS, state.ink);
    discBtn.classList.toggle('on', custom);
    inkNative.el.classList.toggle('on', custom);
    discBtn.style.setProperty('--dot', custom ? state.ink : 'transparent');
    inkNative.el.style.setProperty('--dot', custom ? state.ink : 'transparent');
    if (state.ink) inkNative.input.value = state.ink;
    changed();
  }
  function openPicker(): void {
    openColorPicker({
      value: state.ink || letterInk(),
      recents: loadRecents(),
      onChange: (c) => {
        state.ink = c;
        changed();
      },
      onDone: (c) => setInk(c, true),
    });
  }

  const content = h(
    'div',
    { class: 'pv' },
    pane,
    h(
      'div',
      { class: 'pv-dock' },
      h('div', { class: 'pv-bar' }, annotateBtn, inkTools),
      section([h('div', { class: 'row pv-row' }, textArea)]),
      section(
      [
        slider('Size', 'size', 16, 220, 1, (v) => `${Math.round(v)} px`),
        slider('Line Spacing', 'spacing', 0.8, 2.5, 0.05, (v) => `${v.toFixed(2)}×`),
        slider('Tracking', 'tracking', -0.15, 0.6, 0.01, (v) => `${Math.round(v * 100)}%`),
        h('div', { class: 'row pv-crow' }, h('span', { class: 'row-label', text: 'Letters' }), h('span', { class: 'pv-bgs' }, autoBtn, ...inkBtns, discBtn, inkNative.el)),
        h('div', { class: 'row pv-crow' }, h('span', { class: 'row-label', text: 'Background' }), h('span', { class: 'pv-bgs' }, ...bgButtons, bgDisc, bgNative.el)),
      ],
      ),
    ),
  );

  // ------------------------------------------------------------ screenshot

  /** Everything positioned in page px, for the SVG/PDF writers. */
  function vectorPage(): VectorPage {
    const em = project.ascender - project.descender;
    const lineH = state.size * state.spacing;
    const k = state.size / project.unitsPerEm;
    const firstBaseline = pad() + (lineH - em * k) / 2 + project.ascender * k;
    const placed: VectorPage['placed'] = [];
    for (const g of layout.glyphs) {
      const shapes = glyphs.get(g.char);
      if (!shapes || (shapes.contours.length === 0 && shapes.strokes.length === 0)) continue;
      placed.push({ shapes, ox: pad() + g.x, oy: firstBaseline + g.line * lineH - (g.sup ? lift() * k : 0), ...(g.sup ? { scale: SUP_SCALE } : {}) });
    }
    return { width: stageW, height: stageH, bg: state.bg, ink: letterInk(), k, placed, annotations: strokes };
  }

  /** Hand a file to the share sheet where available, else download it. */
  async function deliverFile(blob: Blob, name: string, type: string): Promise<void> {
    const file = new File([blob], name, { type });
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return; // user closed the sheet
        // Any other failure (e.g. activation expired): fall through to download.
      }
    }
    const url = URL.createObjectURL(blob);
    const a = h('a', { attrs: { href: url, download: name } });
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function exportPreview(): Promise<void> {
    const r = await showAlert({
      title: 'Export Preview',
      message: 'PNG is a picture. SVG and PDF are vectors made from the real letter outlines, so they stay sharp at any size.',
      buttons: [
        { label: 'PNG Image', value: 'png' },
        { label: 'SVG Vector', value: 'svg' },
        { label: 'PDF Vector', value: 'pdf' },
        { label: 'Cancel', value: 'cancel', style: 'cancel' },
      ],
    });
    if (r.button === 'png') await screenshot();
    else if (r.button === 'svg' || r.button === 'pdf') {
      const pg = vectorPage();
      const base = previewFileName(project.name).replace(/\.png$/, '');
      if (r.button === 'svg') await deliverFile(new Blob([buildSvg(pg)], { type: 'image/svg+xml' }), base + '.svg', 'image/svg+xml');
      else await deliverFile(new Blob([buildPdf(pg)], { type: 'application/pdf' }), base + '.pdf', 'application/pdf');
    }
  }

  async function screenshot(): Promise<void> {
    const out = document.createElement('canvas');
    out.width = Math.round(stageW * EXPORT_SCALE);
    out.height = Math.round(stageH * EXPORT_SCALE);
    const ctx = out.getContext('2d');
    if (!ctx) return;
    drawText(ctx, EXPORT_SCALE);
    ctx.setTransform(EXPORT_SCALE, 0, 0, EXPORT_SCALE, 0, 0);
    drawInkStrokes(ctx, strokes, stageW);
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
    if (!blob) {
      await showAlert({ title: 'Couldn’t Save Screenshot', message: 'The image could not be created.', buttons: [{ label: 'OK', value: 'ok', style: 'cancel' }] });
      return;
    }
    await deliverFile(blob, previewFileName(project.name), 'image/png');
  }

  const shareBtn = barButton(icon('share', 24), 'Export Preview', () => void exportPreview());

  // ------------------------------------------------------------ data

  async function loadGlyphs(): Promise<void> {
    glyphs.clear();
    for (const g of await listGlyphs(project.id)) glyphs.set(g.char, shapesOf(g));
    relayout();
  }

  const resize = new ResizeObserver(() => {
    const w = Math.floor(stage.clientWidth);
    const ph = Math.floor(pane.clientHeight);
    if (w > 0 && (w !== stageW || ph !== paneH)) {
      stageW = w;
      paneH = ph;
      relayout();
    }
  });
  resize.observe(stage);
  resize.observe(pane);

  setBg(state.bg);
  setInk(state.ink);
  syncButtons();

  return {
    title: 'Type Preview',
    route: () => ({ kind: 'preview', projectId: project.id }),
    content,
    fullBleed: true,
    trailing: [shareBtn],
    onMount: () => void loadGlyphs(),
    onAppear: () => void loadGlyphs(),
    onDestroy: () => resize.disconnect(),
  };
}

function shapesOf(g: Glyph): Shapes & { advance: number } {
  const s = exportShapes(g);
  return { contours: s.contours, strokes: s.strokes, advance: g.advanceWidth };
}
