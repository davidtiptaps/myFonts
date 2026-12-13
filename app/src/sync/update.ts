// Check for Updates: compares the installed version (__APP_VERSION__) with the server's
// GET /api/version ({ version, notes }) and, if newer, refreshes the service worker and reloads.

import { getServerUrl } from './client.ts';

export interface VersionInfo {
  version: string;
  notes: string;
}

/** Compares dotted numeric versions ("0.9.0" vs "0.10.1"); returns <0, 0 or >0. Ignores "-pre" suffixes. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split('-')[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Asks the server which build it hosts. No PIN needed. */
export async function fetchLatestVersion(): Promise<VersionInfo> {
  // The app is served by the myFonts server itself, so its own origin is the right fallback when the
  // Sync server address was never entered (or was cleared): the update check must not depend on it.
  const base = (await getServerUrl()) ?? (location.protocol === 'https:' || location.protocol === 'http:' ? location.origin : undefined);
  if (!base) throw new Error('Set the server address under Sync first.');
  let res: Response;
  try {
    res = await fetch(`${base}/api/version`, { cache: 'no-store' });
  } catch {
    throw new Error('Couldn’t reach the server. Check that Tailscale is on and the laptop server is running.');
  }
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  const v = (await res.json()) as Partial<VersionInfo>;
  if (typeof v.version !== 'string') throw new Error('The server sent an unexpected answer.');
  return { version: v.version, notes: typeof v.notes === 'string' ? v.notes : '' };
}

export const isNewer = (latest: string, installed: string): boolean => compareVersions(latest, installed) > 0;

/** Fetches the new build through the service worker, then reloads into it. */
export async function applyUpdate(onStep: (label: string) => void = () => {}): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) {
    onStep('Downloading the new version…');
    try {
      await reg.update();
    } catch {
      throw new Error('Couldn’t download the update. Check that Tailscale is on and the laptop server is running, then try again.');
    }
    // The new worker waits (registerType: 'prompt'); tell it to take over, then reload when it does.
    let waiting = reg.waiting;
    if (!waiting && reg.installing) {
      onStep('Installing…');
      const w = reg.installing;
      waiting = await new Promise<ServiceWorker | null>((ok) => {
        w.addEventListener('statechange', () => {
          if (w.state === 'installed') ok(reg.waiting);
          else if (w.state === 'redundant') ok(null);
        });
        setTimeout(() => ok(reg.waiting), 60_000);
      });
      if (!waiting) throw new Error('The update didn’t finish installing. Check your connection and try again.');
    }
    if (waiting) {
      onStep('Restarting…');
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
      waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => location.reload(), 4000);
      // Keep the progress visible until the page reloads.
      await new Promise<void>(() => {});
    }
  }
  onStep('Restarting…');
  location.reload();
  await new Promise<void>(() => {});
}
