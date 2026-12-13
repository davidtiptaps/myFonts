// Colour disc sheet for the letter colour: outer hue ring, inner saturation (x) / brightness (y) disc,
// preset swatches (true black, blue, green, red) and the recent colours. Edits are live; Done keeps the colour.

import { h } from '../ui/dom.ts';
import { presentSheet } from '../ui/overlay.ts';
import { PRESET_COLORS, hexToHsv, hsvToHex, type Hsv } from './color.ts';
import './color-picker.css';

const RING = 0.78; // inner edge of the hue ring as a fraction of the outer radius (disc sits inside it)
const DISC = 0.66; // radius of the S/B disc

export interface ColorPickerOptions {
  value: string;
  recents: readonly string[];
  /** Fires on every change while the sheet is open. */
  onChange: (hex: string) => void;
  /** Fires when Done is tapped with the final colour. */
  onDone: (hex: string) => void;
}

export function openColorPicker(o: ColorPickerOptions): void {
  let hsv: Hsv = hexToHsv(o.value);
  const SIZE = 600; // backing resolution; CSS scales it
  const C = SIZE / 2;

  const ring = h('canvas', { attrs: { width: String(SIZE), height: String(SIZE) } });
  const disc = h('canvas', { attrs: { width: String(SIZE), height: String(SIZE) } });
  const hueKnob = h('div', { class: 'cp-knob cp-hue' });
  const sbKnob = h('div', { class: 'cp-knob' });
  const wheel = h('div', { class: 'cp-wheel' }, ring, disc, hueKnob, sbKnob);
  const chip = h('span', { class: 'cp-chip' });
  const hex = h('span', { class: 'cp-hex' });

  // Hue ring: one thin wedge per degree (no conic-gradient dependency).
  const rctx = ring.getContext('2d');
  if (rctx) {
    for (let a = 0; a < 360; a += 0.5) {
      rctx.beginPath();
      rctx.moveTo(C, C);
      rctx.arc(C, C, C, ((a - 90.6) * Math.PI) / 180, ((a - 89.4) * Math.PI) / 180);
      rctx.closePath();
      rctx.fillStyle = hsvToHex({ h: a, s: 1, v: 1 });
      rctx.fill();
    }
    rctx.globalCompositeOperation = 'destination-out';
    rctx.beginPath();
    rctx.arc(C, C, C * RING, 0, Math.PI * 2);
    rctx.fill();
  }

  function paintDisc(): void {
    const ctx = disc.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(C, C, C * DISC, 0, Math.PI * 2);
    ctx.clip();
    const x0 = C - C * DISC;
    const w = C * DISC * 2;
    ctx.fillStyle = hsvToHex({ h: hsv.h, s: 1, v: 1 });
    ctx.fillRect(x0, x0, w, w);
    let g = ctx.createLinearGradient(x0, 0, x0 + w, 0); // white (s=0) -> pure hue (s=1)
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x0, x0, w, w);
    g = ctx.createLinearGradient(0, x0, 0, x0 + w); // transparent (v=1) -> black (v=0)
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, '#000000');
    ctx.fillStyle = g;
    ctx.fillRect(x0, x0, w, w);
    ctx.restore();
  }

  const pct = (n: number): string => `${(n / SIZE) * 100}%`;
  function sync(): void {
    const cur = hsvToHex(hsv);
    const a = ((hsv.h - 90) * Math.PI) / 180;
    const rm = (C * (1 + RING)) / 2;
    hueKnob.style.left = pct(C + Math.cos(a) * rm);
    hueKnob.style.top = pct(C + Math.sin(a) * rm);
    hueKnob.style.background = hsvToHex({ h: hsv.h, s: 1, v: 1 });
    const r = C * DISC;
    sbKnob.style.left = pct(C - r + hsv.s * 2 * r);
    sbKnob.style.top = pct(C - r + (1 - hsv.v) * 2 * r);
    sbKnob.style.background = cur;
    chip.style.background = cur;
    hex.textContent = cur;
    swatches.forEach((b) => b.classList.toggle('on', b.dataset['hex'] === cur));
  }

  function commit(): void {
    sync();
    o.onChange(hsvToHex(hsv));
  }

  // Which control a drag belongs to is decided where it starts.
  let drag: 'hue' | 'sb' | null = null;
  const apply = (e: PointerEvent): void => {
    const box = wheel.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * SIZE - C;
    const py = ((e.clientY - box.top) / box.height) * SIZE - C;
    if (drag === 'hue') {
      hsv = { ...hsv, h: ((Math.atan2(py, px) * 180) / Math.PI + 90 + 360) % 360 };
      paintDisc();
    } else if (drag === 'sb') {
      // Clamp to the disc's bounding square, then to the circle so the knob stays inside.
      const r = C * DISC;
      let dx = Math.max(-r, Math.min(r, px));
      let dy = Math.max(-r, Math.min(r, py));
      const len = Math.hypot(dx, dy);
      if (len > r) {
        dx = (dx / len) * r;
        dy = (dy / len) * r;
      }
      hsv = { ...hsv, s: (dx + r) / (2 * r), v: 1 - (dy + r) / (2 * r) };
    }
    commit();
  };
  wheel.addEventListener('pointerdown', (e) => {
    const box = wheel.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * SIZE - C;
    const py = ((e.clientY - box.top) / box.height) * SIZE - C;
    const d = Math.hypot(px, py);
    drag = d >= C * (DISC + 0.04) ? 'hue' : 'sb';
    wheel.setPointerCapture(e.pointerId);
    apply(e);
  });
  wheel.addEventListener('pointermove', (e) => drag && apply(e));
  const end = (): void => { drag = null; };
  wheel.addEventListener('pointerup', end);
  wheel.addEventListener('pointercancel', end);

  const pick = (c: string): void => {
    hsv = hexToHsv(c);
    paintDisc();
    commit();
  };
  const swatchBtn = (c: string): HTMLButtonElement => {
    const b = h('button', { attrs: { 'aria-label': `Color ${c}`, style: `background:${c}`, 'data-hex': c.toLowerCase() }, on: { click: () => pick(c) } });
    return b as HTMLButtonElement;
  };
  const swatches = [...PRESET_COLORS, ...o.recents].map(swatchBtn);
  const presetRow = h('div', { class: 'cp-sw' }, ...swatches.slice(0, PRESET_COLORS.length));
  const recentRow = h('div', { class: 'cp-sw' }, ...swatches.slice(PRESET_COLORS.length));

  const content = h(
    'div',
    { class: 'cp' },
    wheel,
    h('div', { class: 'cp-now' }, chip, hex),
    presetRow,
    ...(o.recents.length ? [h('div', { class: 'cp-cap', text: 'Recent' }), recentRow] : []),
  );

  paintDisc();
  sync();
  presentSheet({
    title: 'Letter Color',
    content,
    doneLabel: 'Done',
    onCancel: () => o.onChange(o.value),
    onDone: () => {
      o.onDone(hsvToHex(hsv));
      return true;
    },
  });
}
