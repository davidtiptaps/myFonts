// This install's identity for sync. The server keeps one separate sync space (PIN + fonts) per device ID,
// so two iPads (or an iPad and an iPhone) never see or overwrite each other's data. The ID is random,
// created on first use, kept in the `settings` store and never part of a backup file (a restored backup
// on a new device must not inherit another device's identity). The name is only a label for the server window.

import { getSetting, setSetting } from '../storage/index.ts';

const K_ID = 'sync.deviceId';
const K_NAME = 'sync.deviceName';

/** A default label from the browser's user agent, e.g. "iPad" or "iPhone". */
export function defaultDeviceName(ua: string = navigator.userAgent, maxTouch: number = navigator.maxTouchPoints): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1)) return 'iPad'; // iPadOS reports a Mac UA
  if (/Android/.test(ua)) return 'Android device';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Macintosh/.test(ua)) return 'Mac';
  return 'This device';
}

/** 128 random bits as hex; the server only accepts [A-Za-z0-9-]{16,64}. */
export function makeDeviceId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function getDeviceId(): Promise<string> {
  const have = await getSetting<string>(K_ID);
  if (have) return have;
  const id = makeDeviceId();
  await setSetting(K_ID, id);
  return id;
}

export async function getDeviceName(): Promise<string> {
  return (await getSetting<string>(K_NAME)) ?? defaultDeviceName();
}

export async function setDeviceName(name: string): Promise<string> {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new Error('Enter a name for this device.');
  await setSetting(K_NAME, clean);
  return clean;
}
