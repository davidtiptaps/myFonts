// Kerning-pair editor. Pick a left and a right glyph, nudge the gap with − / +
// (or type a value) and see the pair drawn at its real spacing. Pairs are stored on
// the project (font units, negative = tighter) and written to kern + GPOS on export.

import { drawInk } from '../editor/render.ts';
import type { Glyph } from '../editor/types.ts';
import { exportShapes } from '../layers/model.ts';
import { GLYPH_SET, kernMap, withKern, type KernPair, type Project } from '../library/model.ts';
import { listGlyphs, putProject } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { row, section } from '../ui/list.ts';
import type { PageSpec } from '../ui/nav.ts';

const STEP = 10;
const LIMIT = 1000;

const label = (c: string): string => (c === ' ' ? 'space' : c);

export function kerningPage(project: Project): PageSpec {
  const glyphs = new Map<string, Glyph>();
  let left = 'A';
  let right = 'V';
  let saveTimer = 0;

  const canvas = h('canvas', { class: 'kern-canvas' });
  const valueInput = h('input', { class: 'kern-value', attrs: { type: 'text', inputmode: 'numeric', 'aria-label': 'Kerning value in font units' } });
  const minus = h('button', { class: 'kern-step', text: '−', attrs: { 'aria-label': 'Tighter' } });
  const plus = h('button', { class: 'kern-step', text: '+', attrs: { 'aria-label': 'Looser' } });
  const reset = h('button', { class: 'kern-reset', text: 'Remove Pair' });
  const leftStrip = h('div', { class: 'kern-strip' });
  const rightStrip = h('div', { class: 'kern-strip' });
  const listBody = h('div');

  const current = (): number => kernMap(project.kerning).get(left + right) ?? 0;

  const set = (v: number): void => {
    const value = Math.max(-LIMIT, Math.min(LIMIT, Math.round(v)));
    project.kerning = withKern(project.kerning, left, right, value);
    project.updatedAt = Date.now();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void putProject(project), 300);
    update();
  };

  minus.addEventListener('click', () => set(current() - STEP));
  plus.addEventListener('click', () => set(current() + STEP));
  reset.addEventListener('click', () => set(0));
  valueInput.addEventListener('change', () => {
    const n = Number(valueInput.value.replace('−', '-').trim());
    if (Number.isFinite(n)) set(n);
    else update();
  });

  const drawn = (c: string): boolean => {
    const g = glyphs.get(c);
    if (!g) return false;
    const s = exportShapes(g);
    return s.contours.length + s.strokes.length > 0;
  };

  function strip(host: HTMLElement, selected: string, pick: (c: string) => void): void {
    host.replaceChildren(
      ...GLYPH_SET.filter((c) => drawn(c) || c === selected).map((c) =>
        h('button', { class: `kern-key${c === selected ? ' kern-on' : ''}`, text: label(c), attrs: { 'aria-pressed': String(c === selected) }, on: { click: () => pick(c) } }),
      ),
    );
    host.querySelector('.kern-on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function paint(): void {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(200, canvas.clientWidth);
    const hgt = 200;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const ink = getComputedStyle(canvas).color;
    const upm = project.unitsPerEm;
    const em = project.ascender - project.descender;
    const gl = glyphs.get(left);
    const gr = glyphs.get(right);
    const advL = gl?.advanceWidth ?? upm * 0.6;
    const advR = gr?.advanceWidth ?? upm * 0.6;
    const total = advL + advR + current();
    const k = Math.min((hgt - 24) / em, (w - 32) / Math.max(total, 1));
    const x0 = (w - total * k) / 2;
    const base = 12 + project.ascender * k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Baseline guide.
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--sep');
    ctx.lineWidth = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.moveTo(8, base);
    ctx.lineTo(w - 8, base);
    ctx.stroke();
    const draw = (g: Glyph | undefined, x: number): void => {
      if (!g) return;
      ctx.setTransform(k * dpr, 0, 0, -k * dpr, x * dpr, base * dpr);
      drawInk(ctx, exportShapes(g), ink);
    };
    draw(gl, x0);
    draw(gr, x0 + (advL + current()) * k);
  }

  function renderList(): void {
    const pairs: KernPair[] = project.kerning ?? [];
    if (pairs.length === 0) {
      listBody.replaceChildren(section([row({ label: 'No kerning pairs yet' })], 'Pairs'));
      return;
    }
    listBody.replaceChildren(
      section(
        pairs.map((p) =>
          row({
            label: `${label(p.left)}  ${label(p.right)}`,
            detail: String(p.value),
            onClick: () => {
              left = p.left;
              right = p.right;
              update();
              window.scrollTo?.(0, 0);
            },
          }),
        ),
        `Pairs (${pairs.length})`,
        'Tap a pair to edit it. A value of 0 removes the pair.',
      ),
    );
  }

  function update(): void {
    strip(leftStrip, left, (c) => { left = c; update(); });
    strip(rightStrip, right, (c) => { right = c; update(); });
    const v = current();
    valueInput.value = String(v);
    reset.disabled = v === 0;
    paint();
    renderList();
  }

  const content = h(
    'div',
    { class: 'grouped' },
    h('div', { class: 'kern-stage' }, canvas),
    section(
      [
        h('div', { class: 'kern-pick' }, h('span', { class: 'row-label fixed', text: 'Left' }), leftStrip),
        h('div', { class: 'kern-pick' }, h('span', { class: 'row-label fixed', text: 'Right' }), rightStrip),
        h('div', { class: 'kern-adjust' }, h('span', { class: 'row-label fixed', text: 'Kern' }), minus, valueInput, plus, reset),
      ],
      'Pair',
      `Units are font units (${project.unitsPerEm} per em). Negative moves the glyphs closer.`,
    ),
    listBody,
  );

  const resize = new ResizeObserver(() => paint());
  resize.observe(canvas);
  const scheme = new MutationObserver(() => paint());
  scheme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] });

  const load = async (): Promise<void> => {
    glyphs.clear();
    for (const g of await listGlyphs(project.id)) glyphs.set(g.char, g);
    // Start on the first drawn pair so the preview is not blank.
    const first = GLYPH_SET.filter(drawn);
    if (!drawn(left) && first[0]) left = first[0];
    if (!drawn(right) && (first[1] ?? first[0])) right = (first[1] ?? first[0]) as string;
    update();
  };

  return {
    title: 'Kerning',
    route: () => ({ kind: 'kerning', projectId: project.id }),
    content,
    onMount: () => void load(),
    onDestroy: () => {
      resize.disconnect();
      scheme.disconnect();
      window.clearTimeout(saveTimer);
      void putProject(project);
    },
  };
}
