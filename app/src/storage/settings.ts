// Small key/value records in the `settings` store (backup dates, sync config, PIN hash).

import { done, openDb, request } from './db.ts';

export async function getSetting<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const r = (await request(db.transaction('settings').objectStore('settings').get(key))) as { key: string; value: T } | undefined;
  return r?.value;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key, value });
  await done(tx);
}

export async function deleteSetting(key: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').delete(key);
  await done(tx);
}

/** True when a storage write failed because the device is out of space. */
export function isQuotaError(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22);
}

/** Bytes used and available to this origin, when the browser reports it. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e?.usage !== undefined && e.quota !== undefined ? { usage: e.usage, quota: e.quota } : null;
  } catch {
    return null;
  }
}
