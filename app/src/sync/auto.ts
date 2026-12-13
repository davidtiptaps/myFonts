// Automatic background sync: no taps, no PIN prompts. Runs on launch, when the app returns to the
// foreground, when the network comes back, after glyph edits (debounced) and every few minutes.
// Failures (server unreachable, VPN off, wrong PIN) are silent; the next trigger just tries again.

import { GLYPH_SAVED } from '../editor/page.ts';
import { getPinRecord, getServerUrl, restoreSavedPin, syncNow } from './client.ts';

const MIN_GAP_MS = 15_000;
const EDIT_DELAY_MS = 8_000;
const EVERY_MS = 3 * 60_000;
/** Fired on window after a sync that changed local data (lists may want to refresh). */
export const SYNCED = 'myfonts:synced';

export function startAutoSync(): void {
  let running = false;
  let again = false;
  let last = 0;
  let editTimer: number | undefined;

  const run = async (force = false): Promise<void> => {
    if (running) {
      again = true;
      return;
    }
    if (!force && Date.now() - last < MIN_GAP_MS) return;
    if (navigator.onLine === false) return;
    running = true;
    try {
      if (!(await getServerUrl()) || !(await getPinRecord()) || !(await restoreSavedPin())) return;
      last = Date.now();
      const r = await syncNow();
      if (r.pulled > 0) window.dispatchEvent(new CustomEvent(SYNCED, { detail: r }));
    } catch (e) {
      console.warn('Auto sync skipped:', e instanceof Error ? e.message : e);
    } finally {
      running = false;
      if (again) {
        again = false;
        void run(true);
      }
    }
  };

  void run(true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void run();
  });
  window.addEventListener('pageshow', () => void run());
  window.addEventListener('online', () => void run(true));
  window.addEventListener(GLYPH_SAVED, () => {
    window.clearTimeout(editTimer);
    editTimer = window.setTimeout(() => void run(true), EDIT_DELAY_MS);
  });
  window.setInterval(() => void run(), EVERY_MS);
}
