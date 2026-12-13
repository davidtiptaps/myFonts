// Modal presentations: form sheets, alerts (with optional text field) and
// pull-down menus. All live in one #overlay layer above the navigation stack.

import { animate, h } from './dom.ts';
import { barButton } from './nav.ts';
import { icon, type IconName } from './icons.ts';

function layer(): HTMLElement {
  let el = document.getElementById('overlay');
  if (!el) {
    el = h('div', { attrs: { id: 'overlay' } });
    document.body.append(el);
  }
  return el;
}

/** Keyboard shortcuts only apply to the frontmost overlay. */
const isTop = (el: HTMLElement): boolean => layer().lastElementChild === el;

/** Make everything behind an overlay inert while it is open; returns the undo. */
function trapBackground(): () => void {
  const app = document.getElementById('app');
  if (app) app.inert = true;
  return () => {
    if (app && !layer().querySelector('.backdrop')) app.inert = false;
  };
}

// ---------------------------------------------------------------- sheets

export interface SheetOptions {
  title: string;
  content: HTMLElement;
  doneLabel?: string;
  /** Return false to keep the sheet open (e.g. validation failed). */
  onDone?: () => boolean | Promise<boolean>;
  onCancel?: () => void;
}

export interface SheetHandle {
  close(): Promise<void>;
  setDoneEnabled(enabled: boolean): void;
}

/** iPad form sheet: centered card on wide screens, bottom sheet on narrow ones. */
export function presentSheet(opts: SheetOptions): SheetHandle {
  const release = trapBackground();
  const backdrop = h('div', { class: 'backdrop' });
  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    document.removeEventListener('keydown', onKey);
    await Promise.all([
      animate(sheet, [{ transform: 'translateY(0)' }, { transform: 'translateY(110vh)' }], 340),
      animate(backdrop, [{ opacity: 1 }, { opacity: 0 }], 340, 'ease'),
    ]);
    backdrop.remove();
    release();
  };
  const cancel = (): void => {
    opts.onCancel?.();
    void close();
  };
  const leading = opts.onDone ? [barButton('Cancel', 'Cancel', cancel)] : [];
  const trailingBtn = opts.onDone
    ? barButton(opts.doneLabel ?? 'Done', opts.doneLabel ?? 'Done', async (btn) => {
        btn.disabled = true;
        const ok = await opts.onDone?.();
        btn.disabled = false;
        if (ok) void close();
      }, true)
    : barButton('Done', 'Done', cancel, true);
  const bar = h(
    'header',
    { class: 'navbar sheet-bar' },
    h('div', { class: 'navbar-side navbar-leading' }, ...leading),
    h('div', { class: 'navbar-title', text: opts.title }),
    h('div', { class: 'navbar-side navbar-trailing' }, trailingBtn),
  );
  const sheet = h('div', { class: 'sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title } }, bar, h('div', { class: 'sheet-body' }, opts.content));
  backdrop.append(sheet);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) cancel();
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && isTop(backdrop)) cancel();
  };
  document.addEventListener('keydown', onKey);
  layer().append(backdrop);
  void animate(sheet, [{ transform: 'translateY(110vh)' }, { transform: 'translateY(0)' }], 420);
  void animate(backdrop, [{ opacity: 0 }, { opacity: 1 }], 300, 'ease');
  sheet.querySelector<HTMLElement>('[autofocus]')?.focus();
  return {
    close,
    setDoneEnabled: (enabled) => {
      trailingBtn.disabled = !enabled;
    },
  };
}

// ---------------------------------------------------------------- alerts

export interface AlertButton {
  label: string;
  value: string;
  style?: 'default' | 'cancel' | 'destructive';
}

export interface AlertOptions {
  title: string;
  message?: string;
  buttons: AlertButton[];
  input?: { value: string; placeholder?: string };
}

export interface AlertResult {
  button: string;
  text: string;
}

/** UIAlertController(.alert). Resolves with the tapped button's value and the text field's contents. */
export function showAlert(opts: AlertOptions): Promise<AlertResult> {
  return new Promise((resolve) => {
    const release = trapBackground();
    const backdrop = h('div', { class: 'backdrop dim' });
    const field = opts.input
      ? h('input', { class: 'alert-input', attrs: { type: 'text', value: opts.input.value, placeholder: opts.input.placeholder ?? '', autocapitalize: 'words', enterkeyhint: 'done' } })
      : null;
    const cancelValue = opts.buttons.find((b) => b.style === 'cancel')?.value ?? '';
    const primary = opts.buttons.find((b) => b.style !== 'cancel');
    let finished = false;
    const finish = async (value: string): Promise<void> => {
      if (finished) return;
      finished = true;
      document.removeEventListener('keydown', onKey);
      await animate(backdrop, [{ opacity: 1 }, { opacity: 0 }], 180, 'ease');
      backdrop.remove();
      release();
      resolve({ button: value, text: field?.value ?? '' });
    };
    const buttons = h(
      'div',
      { class: `alert-buttons${opts.buttons.length === 2 ? ' pair' : ''}` },
      ...opts.buttons.map((b) => h('button', { class: `alert-btn ${b.style ?? 'default'}`, text: b.label, on: { click: () => void finish(b.value) } })),
    );
    const box = h(
      'div',
      { class: 'alert', attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': opts.title } },
      h('div', { class: 'alert-text' }, h('div', { class: 'alert-title', text: opts.title }), opts.message ? h('div', { class: 'alert-message', text: opts.message }) : null, field),
      buttons,
    );
    const onKey = (e: KeyboardEvent): void => {
      if (!isTop(backdrop)) return;
      if (e.key === 'Escape') void finish(cancelValue);
      if (e.key === 'Enter' && primary) {
        e.preventDefault();
        void finish(primary.value);
      }
    };
    document.addEventListener('keydown', onKey);
    backdrop.append(box);
    layer().append(backdrop);
    void animate(box, [{ transform: 'scale(1.15)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 260, 'ease-out');
    void animate(backdrop, [{ opacity: 0 }, { opacity: 1 }], 200, 'ease');
    if (field) {
      field.focus();
      field.select();
    } else {
      box.querySelector<HTMLButtonElement>('.alert-btn:not(.cancel)')?.focus();
    }
  });
}

export interface ProgressHandle {
  setStep(label: string): void;
  close(): Promise<void>;
}

/** Modal busy indicator: iOS-style spinner, title and a step label. No buttons; the caller closes it. */
export function showProgress(title: string, step = ''): ProgressHandle {
  const release = trapBackground();
  const backdrop = h('div', { class: 'backdrop dim' });
  const stepEl = h('div', { class: 'alert-message', text: step, attrs: { 'aria-live': 'polite' } });
  const ticks = Array.from({ length: 12 }, (_, i) => h('i', { attrs: { style: `--i:${i}` } }));
  const box = h(
    'div',
    { class: 'alert progress-alert', attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-busy': 'true', 'aria-label': title } },
    h('div', { class: 'alert-text' }, h('div', { class: 'spinner' }, ...ticks), h('div', { class: 'alert-title', text: title }), stepEl),
  );
  backdrop.append(box);
  layer().append(backdrop);
  void animate(box, [{ transform: 'scale(1.15)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 260, 'ease-out');
  void animate(backdrop, [{ opacity: 0 }, { opacity: 1 }], 200, 'ease');
  return {
    setStep: (label) => {
      stepEl.textContent = label;
    },
    close: async () => {
      await animate(backdrop, [{ opacity: 1 }, { opacity: 0 }], 180, 'ease');
      backdrop.remove();
      release();
    },
  };
}

export async function confirmDestructive(title: string, message: string, actionLabel: string): Promise<boolean> {
  const r = await showAlert({
    title,
    message,
    buttons: [
      { label: 'Cancel', value: 'cancel', style: 'cancel' },
      { label: actionLabel, value: 'ok', style: 'destructive' },
    ],
  });
  return r.button === 'ok';
}

/** Text prompt; resolves null when cancelled. */
export async function promptText(title: string, value: string, actionLabel = 'Save', message?: string): Promise<string | null> {
  const r = await showAlert({
    title,
    ...(message !== undefined ? { message } : {}),
    input: { value },
    buttons: [
      { label: 'Cancel', value: 'cancel', style: 'cancel' },
      { label: actionLabel, value: 'ok' },
    ],
  });
  return r.button === 'ok' ? r.text : null;
}

// ---------------------------------------------------------------- menus

export interface MenuItem {
  label: string;
  icon?: IconName;
  destructive?: boolean;
  action: () => void;
  /** Run the action inside the tap itself (before the close animation). Needed for file pickers: iOS only opens them within the user gesture. */
  immediate?: boolean;
}

/**
 * Pull-down menu anchored under an element (or at a point, for long-press).
 * Right-aligned to the anchor, clamped to the viewport, flipped above when
 * there is no room below.
 */
export function showMenu(anchor: HTMLElement | { x: number; y: number }, items: MenuItem[]): void {
  const catcher = h('div', { class: 'menu-catcher' });
  const menu = h(
    'div',
    { class: 'menu', attrs: { role: 'menu' } },
    ...items.map((it) =>
      h(
        'button',
        { class: `menu-item${it.destructive ? ' destructive' : ''}`, attrs: { role: 'menuitem' }, on: { click: () => { if (it.immediate && !closed) { void close(); it.action(); } else void close().then((wasOpen) => wasOpen && it.action()); } } },
        h('span', { text: it.label }),
        it.icon ? icon(it.icon, 20) : null,
      ),
    ),
  );
  let closed = false;
  /** Resolves true for the call that actually closed the menu, so an item fires once. */
  const close = async (): Promise<boolean> => {
    if (closed) return false;
    closed = true;
    document.removeEventListener('keydown', onKey);
    await animate(menu, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.9)' }], 150, 'ease-in');
    catcher.remove();
    return true;
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && isTop(catcher)) void close();
  };
  catcher.addEventListener('pointerdown', (e) => {
    if (e.target === catcher) void close();
  });
  document.addEventListener('keydown', onKey);
  catcher.append(menu);
  layer().append(catcher);

  const margin = 8;
  const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : new DOMRect(anchor.x, anchor.y, 0, 0);
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  const left = Math.min(Math.max(margin, rect.right - mw), innerWidth - mw - margin);
  const below = rect.bottom + 6;
  const top = below + mh + margin <= innerHeight ? below : Math.max(margin, rect.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.transformOrigin = `${rect.right - left}px ${top >= below ? 0 : mh}px`;
  void animate(menu, [{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'scale(1)' }], 260);
}
