// UINavigationController-style stack: translucent bar, large title that
// collapses into the bar on scroll, push/pop slide transitions, back button
// labelled with the previous title, and a left-edge swipe to go back.

import { animate, h } from './dom.ts';
import { icon } from './icons.ts';
import type { Route } from './resume.ts';

export interface PageSpec {
  title: string;
  content: HTMLElement;
  /** Buttons on the right of the bar (use barButton()). */
  trailing?: HTMLElement[];
  /** Called once the page is in the stack, with a handle to update its title. */
  onMount?: (handle: PageHandle) => void;
  /** Called each time the page becomes the top page again after a pop. */
  onAppear?: () => void;
  onDestroy?: () => void;
  /** Full-screen content (editor canvas): no large title, bar always opaque, no page scrolling. */
  fullBleed?: boolean;
  /** Describes this screen as plain data so it can be re-opened after an app update. */
  route?: () => Route;
}

export interface PageHandle {
  setTitle(title: string): void;
}

interface Entry {
  spec: PageSpec;
  el: HTMLElement;
  barTitle: HTMLElement;
  largeTitle: HTMLElement;
  backLabel: HTMLElement | null;
}

const PUSH_MS = 420;
/** Scroll distance after which the large title has slid under the bar. */
const COLLAPSE_AT = 38;
const EDGE = 24;

export class NavStack {
  private readonly stack: Entry[] = [];
  private busy = false;

  constructor(private readonly root: HTMLElement) {
    root.classList.add('nav-root');
    this.installEdgeSwipe();
  }

  get depth(): number {
    return this.stack.length;
  }

  /** Routes of all open screens, bottom first (screens without a route are skipped). */
  routes(): Route[] {
    return this.stack.flatMap((e) => {
      const r = e.spec.route?.();
      if (!r) return [];
      const scroll = e.el.querySelector<HTMLElement>('.page-scroll')?.scrollTop ?? 0;
      return [scroll > 0 ? { ...r, scroll } : r];
    });
  }

  /** Scrolls the top page (used when restoring; content may still be loading, so retry briefly). */
  scrollTopPageTo(y: number): void {
    const el = this.stack.at(-1)?.el.querySelector<HTMLElement>('.page-scroll');
    if (!el || y <= 0) return;
    for (const ms of [50, 250, 700]) window.setTimeout(() => { el.scrollTop = y; }, ms);
  }

  async push(spec: PageSpec, animated = true): Promise<PageHandle> {
    const prev = this.stack.at(-1);
    const entry = this.build(spec, prev?.spec.title);
    this.stack.push(entry);
    this.root.append(entry.el);
    const handle: PageHandle = {
      setTitle: (title) => {
        entry.spec.title = title;
        entry.barTitle.textContent = title;
        entry.largeTitle.textContent = title;
        const next = this.stack[this.stack.indexOf(entry) + 1];
        if (next?.backLabel) next.backLabel.textContent = title;
      },
    };
    spec.onMount?.(handle);
    if (prev && animated) {
      this.busy = true;
      await Promise.all([
        animate(entry.el, [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], PUSH_MS),
        animate(prev.el, [{ transform: 'translateX(0)', filter: 'brightness(1)' }, { transform: 'translateX(-30%)', filter: 'brightness(0.92)' }], PUSH_MS),
      ]);
      this.busy = false;
    }
    if (prev) this.setHidden(prev, true);
    return handle;
  }

  async pop(animated = true): Promise<void> {
    if (this.stack.length < 2 || this.busy) return;
    const top = this.stack.pop();
    const below = this.stack.at(-1);
    if (!top || !below) return;
    this.setHidden(below, false);
    if (animated) {
      this.busy = true;
      await Promise.all([
        animate(top.el, [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }], PUSH_MS),
        animate(below.el, [{ transform: 'translateX(-30%)', filter: 'brightness(0.92)' }, { transform: 'translateX(0)', filter: 'brightness(1)' }], PUSH_MS),
      ]);
      this.busy = false;
    }
    top.el.remove();
    top.spec.onDestroy?.();
    below.spec.onAppear?.();
  }

  private setHidden(entry: Entry, hidden: boolean): void {
    entry.el.hidden = hidden;
    entry.el.inert = hidden;
  }

  private build(spec: PageSpec, previousTitle: string | undefined): Entry {
    const barTitle = h('div', { class: 'navbar-title', text: spec.title });
    const largeTitle = h('h1', { class: 'large-title', text: spec.title });
    let backLabel: HTMLElement | null = null;
    const leading = h('div', { class: 'navbar-side navbar-leading' });
    if (previousTitle !== undefined) {
      backLabel = h('span', { class: 'back-label', text: previousTitle });
      leading.append(
        h('button', { class: 'bar-btn back-btn', attrs: { 'aria-label': `Back to ${previousTitle}` }, on: { click: () => void this.pop() } }, icon('chevronLeft', 24), backLabel),
      );
    }
    const trailing = h('div', { class: 'navbar-side navbar-trailing' }, ...(spec.trailing ?? []));
    const bar = h('header', { class: 'navbar' }, leading, barTitle, trailing);
    const scroll = spec.fullBleed ? h('div', { class: 'page-full' }, spec.content) : h('div', { class: 'page-scroll' }, largeTitle, spec.content);
    const el = h('section', { class: spec.fullBleed ? 'page scrolled full' : 'page' }, bar, scroll);
    // iOS scroll-edge appearance: bar is clear at the top, frosted once content scrolls under it.
    scroll.addEventListener('scroll', () => el.classList.toggle('scrolled', scroll.scrollTop > COLLAPSE_AT), { passive: true });
    return { spec, el, barTitle, largeTitle, backLabel };
  }

  /**
   * Interactive back gesture. A pen or finger that starts within EDGE px of the
   * left edge drags the top page; releasing past 1/3 of the width, or flicking
   * right faster than 0.5 px/ms, completes the pop, otherwise it springs back.
   */
  private installEdgeSwipe(): void {
    let start: { id: number; x: number; t: number } | null = null;
    let dx = 0;
    const pair = (): [Entry, Entry] | null => {
      const top = this.stack.at(-1);
      const below = this.stack.at(-2);
      return top && below ? [top, below] : null;
    };
    const place = (x: number): void => {
      const p = pair();
      if (!p) return;
      const w = this.root.clientWidth;
      p[0].el.style.transform = `translateX(${x}px)`;
      p[1].el.style.transform = `translateX(${-0.3 * (w - x)}px)`;
    };
    this.root.addEventListener('pointerdown', (e) => {
      // Full-bleed pages (the drawing canvas) own every touch, so no edge swipe there.
      if (this.busy || this.stack.length < 2 || e.clientX > EDGE || this.stack.at(-1)?.spec.fullBleed) return;
      start = { id: e.pointerId, x: e.clientX, t: e.timeStamp };
      dx = 0;
    });
    this.root.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const p = pair();
      if (!p) return;
      if (dx === 0) {
        this.setHidden(p[1], false);
        try {
          this.root.setPointerCapture(e.pointerId);
        } catch {
          // Pointer already gone.
        }
      }
      dx = Math.max(1, e.clientX - start.x);
      place(dx);
    });
    const end = (e: PointerEvent): void => {
      if (!start || e.pointerId !== start.id) return;
      const p = pair();
      const velocity = dx / Math.max(1, e.timeStamp - start.t);
      const commit = e.type === 'pointerup' && (dx > this.root.clientWidth / 3 || velocity > 0.5);
      start = null;
      if (!p || dx === 0) return;
      const [top, below] = p;
      const w = this.root.clientWidth;
      const ms = 260;
      this.busy = true;
      const target = commit ? w : 0;
      void Promise.all([
        animate(top.el, [{ transform: `translateX(${dx}px)` }, { transform: `translateX(${target}px)` }], ms, 'ease-out'),
        animate(below.el, [{ transform: `translateX(${-0.3 * (w - dx)}px)` }, { transform: `translateX(${-0.3 * (w - target)}px)` }], ms, 'ease-out'),
      ]).then(() => {
        top.el.style.transform = '';
        below.el.style.transform = '';
        this.busy = false;
        if (commit) void this.pop(false);
        else this.setHidden(below, true);
      });
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
  }
}

/** Icon or text button for a navigation bar. */
export function barButton(content: SVGSVGElement | string, label: string, onClick: (btn: HTMLButtonElement) => void, bold = false): HTMLButtonElement {
  const btn = h('button', { class: `bar-btn${bold ? ' bold' : ''}${typeof content === 'string' ? ' text' : ''}`, attrs: { 'aria-label': label } }, content);
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}
