// Layer panel: a floating list beside the canvas, top layer first.
// Each row: drag grip (reorder), kind icon, name, show/hide, lock. Tapping a
// row makes it the active layer; the active row also shows its opacity
// slider and Rename / Duplicate / Delete. "+" adds a drawing layer or imports
// an image or a PDF page as a reference layer. All edits are undoable.

import type { Glyph } from '../editor/types.ts';
import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { promptText, showMenu } from '../ui/overlay.ts';
import { drawingLayers, duplicateLayer, findLayer, moveLayer, newDrawingLayer, nextDrawingName, type Layer } from './model.ts';

export interface LayerHost {
  readonly glyph: Glyph;
  /** Make a layer active (not an undo step). */
  setActive(id: string): void;
  /** Undoable change: snapshot, mutate, save, redraw. */
  commit(mutate: (g: Glyph) => void): void;
  /** For live slider drags: snapshot first, then `changed(false)` per move and `changed(true)` at the end. */
  beginChange(): void;
  changed(final: boolean): void;
  importImage(): void;
  importPdf(): void;
}

export class LayerPanel {
  readonly el: HTMLElement;
  private readonly list: HTMLElement;

  constructor(private readonly host: LayerHost) {
    const add = h('button', { class: 'bar-btn', attrs: { 'aria-label': 'Add Layer' } }, icon('plus', 24));
    add.addEventListener('click', () =>
      showMenu(add, [
        { label: 'Drawing Layer', icon: 'brush', action: () => this.addDrawing() },
        { label: 'Image…', icon: 'photo', action: () => host.importImage() },
        { label: 'PDF Page…', icon: 'doc', action: () => host.importPdf() },
      ]),
    );
    this.list = h('div', { class: 'layer-list', attrs: { role: 'list' } });
    this.el = h('aside', { class: 'layer-panel', attrs: { 'aria-label': 'Layers' } }, h('header', { class: 'layer-head' }, h('span', { class: 'layer-title', text: 'Layers' }), add), this.list);
    this.el.hidden = true;
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  toggle(): void {
    this.el.hidden = !this.el.hidden;
    if (this.open) this.render();
  }

  private addDrawing(): void {
    const layer = newDrawingLayer(nextDrawingName(this.host.glyph.layers));
    this.host.commit((g) => {
      // New drawing layers go above the active layer.
      const at = g.layers.findIndex((l) => l.id === g.activeLayerId);
      g.layers.splice(at + 1, 0, layer);
      g.activeLayerId = layer.id;
    });
  }

  render(): void {
    if (!this.open) return;
    const g = this.host.glyph;
    const rows = [...g.layers].reverse().map((layer, displayIndex) => this.row(layer, displayIndex));
    this.list.replaceChildren(...rows);
  }

  private row(layer: Layer, displayIndex: number): HTMLElement {
    const g = this.host.glyph;
    const active = layer.id === g.activeLayerId;
    const toggleBtn = (on: boolean, onIcon: 'eye' | 'lock', offIcon: 'eyeSlash' | 'lockOpen', label: string, flip: () => void): HTMLButtonElement => {
      const b = h('button', { class: `layer-toggle${on ? '' : ' off'}`, attrs: { 'aria-label': label, 'aria-pressed': String(on) } }, icon(on ? onIcon : offIcon, 20));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        flip();
      });
      return b;
    };
    const grip = h('span', { class: 'layer-grip', attrs: { 'aria-label': `Reorder ${layer.name}` } }, icon('grip', 18));
    const main = h(
      'div',
      { class: 'layer-main' },
      grip,
      h('span', { class: 'layer-kind' }, icon(layer.kind === 'reference' ? 'photo' : 'brush', 18)),
      h('span', { class: 'layer-name', text: layer.name }),
      h('span', { class: 'layer-sub', text: layer.kind === 'reference' ? 'Reference' : '' }),
      toggleBtn(layer.visible, 'eye', 'eyeSlash', layer.visible ? 'Hide layer' : 'Show layer', () =>
        this.host.commit((gl) => {
          const l = findLayer(gl, layer.id);
          if (l) l.visible = !l.visible;
        }),
      ),
      toggleBtn(layer.locked, 'lock', 'lockOpen', layer.locked ? 'Unlock layer' : 'Lock layer', () =>
        this.host.commit((gl) => {
          const l = findLayer(gl, layer.id);
          if (l) l.locked = !l.locked;
        }),
      ),
    );
    const el = h('div', { class: `layer-row${active ? ' active' : ''}`, attrs: { role: 'listitem' } }, main);
    main.addEventListener('click', () => {
      if (!active) this.host.setActive(layer.id);
    });
    if (active) el.append(this.details(layer));
    this.installDrag(grip, el, displayIndex);
    return el;
  }

  /** Opacity slider and actions for the active layer. */
  private details(layer: Layer): HTMLElement {
    const g = this.host.glyph;
    const pct = h('span', { class: 'layer-pct', text: `${Math.round(layer.opacity * 100)}%` });
    const slider = h('input', { attrs: { type: 'range', min: '0', max: '1', step: '0.01', value: String(layer.opacity), 'aria-label': 'Opacity' } });
    slider.addEventListener('pointerdown', () => this.host.beginChange());
    slider.addEventListener('input', () => {
      layer.opacity = Number(slider.value);
      pct.textContent = `${Math.round(layer.opacity * 100)}%`;
      this.host.changed(false);
    });
    slider.addEventListener('change', () => this.host.changed(true));
    const lastDrawing = layer.kind === 'drawing' && drawingLayers(g).length === 1;
    const action = (label: string, onClick: () => void, disabled = false): HTMLButtonElement =>
      h('button', { class: 'layer-action', text: label, attrs: disabled ? { disabled: '' } : {}, on: { click: onClick } });
    return h(
      'div',
      { class: 'layer-details' },
      h('div', { class: 'layer-opacity' }, h('span', { text: 'Opacity' }), slider, pct),
      h(
        'div',
        { class: 'layer-actions' },
        action('Rename', () => void this.rename(layer)),
        action('Duplicate', () =>
          this.host.commit((gl) => {
            const at = gl.layers.findIndex((l) => l.id === layer.id);
            const copy = duplicateLayer(layer, gl.layers.map((l) => l.name));
            gl.layers.splice(at + 1, 0, copy);
            gl.activeLayerId = copy.id;
          }),
        ),
        // A glyph always keeps one drawing layer, so there is somewhere to draw.
        action('Delete', () =>
          this.host.commit((gl) => {
            const at = gl.layers.findIndex((l) => l.id === layer.id);
            gl.layers.splice(at, 1);
            gl.activeLayerId = (gl.layers[Math.min(at, gl.layers.length - 1)] ?? gl.layers[0])?.id ?? '';
          }),
          lastDrawing,
        ),
      ),
    );
  }

  private async rename(layer: Layer): Promise<void> {
    const name = (await promptText('Rename Layer', layer.name))?.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!name || name === layer.name) return;
    this.host.commit((g) => {
      const l = findLayer(g, layer.id);
      if (l) l.name = name;
    });
  }

  /**
   * Drag to reorder. Rows can differ in height (the active row is taller), so
   * at drag start we record each row's centre; the drop slot is the number of
   * other rows whose centre lies above the dragged row's current centre.
   * Rows passed over slide by the dragged row's height to open the gap.
   */
  private installDrag(grip: HTMLElement, rowEl: HTMLElement, from: number): void {
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rows = [...this.list.children] as HTMLElement[];
      const centres = rows.map((r) => r.offsetTop + r.offsetHeight / 2);
      const startY = e.clientY;
      const size = rowEl.offsetHeight + 6;
      let to = from;
      rowEl.classList.add('dragging');
      try {
        grip.setPointerCapture(e.pointerId);
      } catch {
        // Pointer already gone.
      }
      const move = (ev: PointerEvent): void => {
        const dy = ev.clientY - startY;
        rowEl.style.transform = `translateY(${dy}px)`;
        const centre = (centres[from] ?? 0) + dy;
        to = centres.filter((c, i) => i !== from && c < centre).length;
        rows.forEach((r, i) => {
          if (i === from) return;
          const shift = from < to && i > from && i <= to ? -size : from > to && i >= to && i < from ? size : 0;
          r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
      };
      const up = (): void => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        for (const r of rows) r.style.transform = '';
        rowEl.classList.remove('dragging');
        if (to === from) return;
        // Display order is top-first; layers are stored bottom-first.
        this.host.commit((g) => {
          const n = g.layers.length;
          moveLayer(g.layers, n - 1 - from, n - 1 - to);
        });
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  }
}
