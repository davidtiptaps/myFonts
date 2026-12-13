// App side of sync. Server contract (implemented in server/src), all over HTTPS. Every request carries
// X-MyFonts-Pin and X-MyFonts-Device (this install's random ID; see device.ts) plus X-MyFonts-Device-Name
// (percent-encoded label). The server keeps a separate PIN and a separate set of backups per device ID:
//   GET  /api/projects        -> [{ id, updatedAt }]
//   GET  /api/projects/:id    -> ProjectBackup JSON (same shape as a font backup file)
//   PUT  /api/projects/:id    <- ProjectBackup JSON; server keeps the older copy in server/data/
//   POST /api/pin             <- { pin }  change the PIN (header carries the old one)
// A device the server hasn't seen yet is registered with the first PIN it sends (salted hash stored).
// 401 = wrong PIN, 426 = app too old (no device header). The server URL is kept in the `settings` store.

import { base64ToBlob, blobToBase64, makeBackup, parseBackup, type ProjectBackup } from '../export/backup.ts';
import { deleteSetting, getSetting, listGlyphs, listImages, listProjects, replaceProject, setSetting } from '../storage/index.ts';
import { getDeviceId, getDeviceName } from './device.ts';
import { checkPin, getSessionPin, isValidPin, makePinRecord, setSessionPin, type PinRecord } from './pin.ts';
import { clearDeletions, getDeleted } from './deleted.ts';
import { planSync, type ProjectStamp } from './plan.ts';

const K_URL = 'sync.server';
const K_PIN = 'sync.pin';
const K_LAST = 'sync.last';
/** The PIN itself, remembered on this device so it is never asked for again (cleared with Remove PIN). */
const K_PIN_PLAIN = 'sync.pinPlain';

export const getServerUrl = (): Promise<string | undefined> => getSetting<string>(K_URL);
export const getPinRecord = (): Promise<PinRecord | undefined> => getSetting<PinRecord>(K_PIN);
export const getLastSync = (): Promise<number | undefined> => getSetting<number>(K_LAST);

/** Accepts "laptop.tailnet.ts.net:8443" or a full URL; stores it as https://host[:port] without a trailing slash. */
export function normalizeServerUrl(input: string): string {
  const t = input.trim().replace(/\/+$/, '');
  if (!t) throw new Error('Enter the server address.');
  const url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  if (url.protocol !== 'https:') throw new Error('The server address must start with https://.');
  return url.origin;
}

export async function setServerUrl(input: string): Promise<string> {
  const url = normalizeServerUrl(input);
  await setSetting(K_URL, url);
  return url;
}

export async function setPin(pin: string): Promise<void> {
  await setSetting(K_PIN, await makePinRecord(pin));
  await setSetting(K_PIN_PLAIN, pin);
  setSessionPin(pin);
}

export async function removePin(): Promise<void> {
  await deleteSetting(K_PIN);
  await deleteSetting(K_PIN_PLAIN);
  setSessionPin(null);
}

/** Verify a typed PIN against the stored hash and remember it for this session. */
export async function unlockWithPin(pin: string): Promise<boolean> {
  const rec = await getPinRecord();
  if (!rec || !isValidPin(pin) || !(await checkPin(rec, pin))) return false;
  setSessionPin(pin);
  await setSetting(K_PIN_PLAIN, pin);
  return true;
}

/** Load the remembered PIN into the session (called at launch). True when one was restored. */
export async function restoreSavedPin(): Promise<boolean> {
  if (getSessionPin()) return true;
  const saved = await getSetting<string>(K_PIN_PLAIN);
  if (!saved || !isValidPin(saved)) return false;
  setSessionPin(saved);
  return true;
}

export class SyncAuthError extends Error {}

export interface SyncResult {
  pushed: number;
  pulled: number;
  unchanged: number;
  removed: number;
}

async function api(base: string, path: string, init: RequestInit = {}): Promise<Response> {
  const pin = getSessionPin();
  if (!pin) throw new SyncAuthError('Enter your PIN first.');
  let res: Response;
  try {
    const [device, name] = await Promise.all([getDeviceId(), getDeviceName()]);
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), 'X-MyFonts-Pin': pin, 'X-MyFonts-Device': device, 'X-MyFonts-Device-Name': encodeURIComponent(name) },
    });
  } catch {
    throw new Error('Couldn’t reach the server. Check that Tailscale is on and the laptop server is running.');
  }
  if (res.status === 401) {
    setSessionPin(null);
    throw new SyncAuthError('Wrong PIN.');
  }
  if (res.status === 426) throw new Error('The server needs a newer version of the app. Use Check for Updates.');
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  return res;
}

async function exportProject(id: string): Promise<ProjectBackup | undefined> {
  const project = (await listProjects()).find((p) => p.id === id);
  if (!project) return undefined;
  const [glyphs, images] = await Promise.all([listGlyphs(id), listImages(id)]);
  const encoded = await Promise.all(images.map(async (i) => ({ id: i.id, type: i.blob.type, data: await blobToBase64(i.blob) })));
  return makeBackup(project, glyphs, encoded, __APP_VERSION__);
}

/** Two-way sync, newest edit wins per project. Needs the session PIN (see unlockWithPin). */
export async function syncNow(): Promise<SyncResult> {
  const base = await getServerUrl();
  if (!base) throw new Error('Set the server address first.');
  const local: ProjectStamp[] = (await listProjects()).map((p) => ({ id: p.id, updatedAt: p.updatedAt }));
  const remote = (await (await api(base, '/api/projects')).json()) as ProjectStamp[];
  const deleted = await getDeleted();
  const plan = planSync(local, remote, new Set(Object.keys(deleted)));
  // Deletes first: tell the server what was deleted here, so it is not pulled back below or on a later sync.
  for (const id of plan.remove) {
    await api(base, `/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  // Fonts the server no longer has need no more tombstone.
  await clearDeletions([...Object.keys(deleted).filter((id) => !remote.some((r) => r.id === id) || plan.remove.includes(id))]);
  for (const id of plan.push) {
    const b = await exportProject(id);
    if (b) await api(base, `/api/projects/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  }
  for (const id of plan.pull) {
    const b = parseBackup(await (await api(base, `/api/projects/${encodeURIComponent(id)}`)).text());
    // Deleted on this device while the download was running: leave it deleted.
    if (id in (await getDeleted())) continue;
    await replaceProject({ project: b.project, glyphs: b.glyphs, images: b.images.map((i) => ({ id: i.id, blob: base64ToBlob(i.data, i.type) })) });
  }
  await setSetting(K_LAST, Date.now());
  return { pushed: plan.push.length, pulled: plan.pull.length, unchanged: plan.same.length, removed: plan.remove.length };
}

export interface ServerBackup {
  id: string;
  createdAt: number;
  fonts: { id: string; name: string }[];
}

/** The laptop's last backup snapshots, newest first. */
export async function listServerBackups(): Promise<ServerBackup[]> {
  const base = await getServerUrl();
  if (!base) throw new Error('Set the server address first.');
  return (await (await api(base, '/api/snapshots')).json()) as ServerBackup[];
}

/** Bring back the fonts of a server backup that were deleted, then sync so they arrive here. Returns their count. */
export async function restoreServerBackup(snapshotId: string): Promise<number> {
  const base = await getServerUrl();
  if (!base) throw new Error('Set the server address first.');
  const r = (await (await api(base, `/api/snapshots/${encodeURIComponent(snapshotId)}/restore`, { method: 'POST' })).json()) as { restored: string[] };
  await clearDeletions(r.restored);
  await syncNow();
  return r.restored.length;
}

/** Change the PIN on the server (using the current session PIN) and then locally. */
export async function changePin(newPin: string): Promise<void> {
  if (!isValidPin(newPin)) throw new Error('A PIN is exactly 4 digits.');
  const base = await getServerUrl();
  if (base && getSessionPin()) await api(base, '/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: newPin }) });
  await setPin(newPin);
}
