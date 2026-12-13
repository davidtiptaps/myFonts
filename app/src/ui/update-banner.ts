// Background update check + iOS-style banner. Checks on launch, when the app returns to the
// foreground and every few minutes. Shows "Update Available" on any screen with an Update
// button; the X hides it for a while and it comes back on a later check.

import { fetchLatestVersion, isNewer, type VersionInfo } from '../sync/index.ts';
import { animate, h } from './dom.ts';
import { icon } from './icons.ts';
import { performUpdate } from './update-flow.ts';

const CHECK_EVERY_MS = 5 * 60_000;
/** Minimum gap between checks (foreground events can fire in bursts). */
const MIN_GAP_MS = 20_000;
/** How long a dismissed banner stays away. */
const SNOOZE_MS = 30 * 60_000;

export function startUpdateWatcher(): void {
  let banner: HTMLElement | null = null;
  let shownVersion = '';
  let snoozeUntil = 0;
  let lastCheck = 0;
  let updating = false;
  let retries = 0;

  const hide = async (): Promise<void> => {
    const b = banner;
    banner = null;
    if (!b) return;
    await animate(b, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-120%)', opacity: 0 }], 220, 'ease-in');
    b.remove();
  };

  const show = (latest: VersionInfo): void => {
    if (banner && shownVersion === latest.version) return;
    void hide();
    shownVersion = latest.version;
    const update = h('button', {
      class: 'upd-btn',
      text: 'Update',
      on: {
        click: () => {
          if (updating) return;
          updating = true;
          void hide().then(() => performUpdate(latest)).finally(() => {
            updating = false;
          });
        },
      },
    });
    const close = h('button', {
      class: 'upd-close',
      attrs: { 'aria-label': 'Dismiss' },
      on: {
        click: () => {
          snoozeUntil = Date.now() + SNOOZE_MS;
          void hide();
        },
      },
    }, icon('xmark', 18));
    const el = h(
      'div',
      { class: 'upd-banner', attrs: { role: 'status' } },
      h('div', { class: 'upd-text' }, h('div', { class: 'upd-title', text: 'Update Available' }), h('div', { class: 'upd-sub', text: `myFonts ${latest.version} is ready.` })),
      update,
      close,
    );
    banner = el;
    document.body.append(el);
    void animate(el, [{ transform: 'translateY(-120%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], 380, 'cubic-bezier(0.2, 0.9, 0.3, 1)');
  };

  const check = async (): Promise<void> => {
    if (updating || document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastCheck < MIN_GAP_MS) return;
    lastCheck = now;
    try {
      const latest = await fetchLatestVersion();
      if (isNewer(latest.version, __APP_VERSION__)) {
        if (Date.now() >= snoozeUntil) show(latest);
      } else void hide();
    } catch (e) {
      // Offline or Tailscale off: stay quiet, but retry soon (the VPN is often not up yet at launch).
      console.warn('Update check failed:', e);
      lastCheck = 0;
      if (retries < 3) window.setTimeout(() => void check(), 15_000 * ++retries);
      return;
    }
    retries = 0;
  };

  void check();
  window.setInterval(() => void check(), CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => void check());
  window.addEventListener('online', () => void check());
}
