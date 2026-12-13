// Per-device sync spaces. Every installed copy of the app generates a random device ID and sends it in
// X-MyFonts-Device. The server keeps one folder per device, with its own PIN hash and its own backups:
//   data/devices/<deviceId>/{device.json, pin.json, projects/, older/}
// A device that has never been seen is registered by the first PIN it sends. Devices can't see each
// other's fonts: a request is only ever answered from the folder of the ID (and PIN) it presented.
//
// Migration: older servers kept a single store (data/pin.json, data/projects/, data/older/). The first new
// device whose PIN matches that old PIN (or any new device, if the old store never got a PIN) takes it over;
// the files are moved into that device's folder, so nothing is copied or lost.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PIN_PATTERN, PinStore } from './pin.js';
import { ProjectStore } from './store.js';

export const DEVICE_ID_PATTERN = /^[A-Za-z0-9-]{16,64}$/;
export const MAX_DEVICES = 50;
const MAX_NAME = 40;

export interface DeviceMeta {
  name: string;
  createdAt: number;
  lastSeen: number;
  lastSync: number | null;
  migratedFromSharedStore?: boolean;
  /** Plain PIN, kept only so the server window can show it to the owner (the real check uses the hash). */
  pinShown?: string;
}

export class Device {
  readonly pin: PinStore;
  readonly store: ProjectStore;

  constructor(
    readonly id: string,
    readonly dir: string,
    public meta: DeviceMeta,
  ) {
    this.pin = new PinStore(join(dir, 'pin.json'));
    this.store = new ProjectStore(dir);
  }

  save(): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, 'device.json.tmp');
    writeFileSync(tmp, JSON.stringify(this.meta, null, 2));
    renameSync(tmp, join(this.dir, 'device.json'));
  }

  touch(name: string | undefined, synced: boolean): void {
    this.meta.lastSeen = Date.now();
    if (synced) this.meta.lastSync = this.meta.lastSeen;
    if (name) this.meta.name = name;
    this.save();
  }
}

/** Header values are percent-encoded by the app; returns a short, printable name (or undefined). */
export function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  let s = raw;
  try {
    s = decodeURIComponent(raw);
  } catch {
    /* use as is */
  }
  s = s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME);
  return s || undefined;
}

export type Resolved = { ok: true; device: Device; created: boolean; migrated: boolean } | { ok: false; reason: 'bad-pin' | 'too-many' };

export class DeviceRegistry {
  private readonly root: string;
  private readonly cache = new Map<string, Device>();

  constructor(private readonly dataDir: string) {
    this.root = join(dataDir, 'devices');
    mkdirSync(this.root, { recursive: true });
  }

  /** All registered devices, newest activity first. */
  list(): Device[] {
    const out: Device[] = [];
    for (const id of readdirSync(this.root)) {
      const d = this.load(id);
      if (d) out.push(d);
    }
    return out.sort((a, b) => b.meta.lastSeen - a.meta.lastSeen);
  }

  private load(id: string): Device | undefined {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const dir = join(this.root, id);
    const metaFile = join(dir, 'device.json');
    if (!DEVICE_ID_PATTERN.test(id) || !existsSync(metaFile)) return undefined;
    try {
      const d = new Device(id, dir, JSON.parse(readFileSync(metaFile, 'utf8')) as DeviceMeta);
      this.cache.set(id, d);
      return d;
    } catch {
      return undefined;
    }
  }

  private get legacyPinFile(): string {
    return join(this.dataDir, 'pin.json');
  }

  /** True while the old single shared store (pre per-device) still has data waiting for its first device. */
  get hasUnclaimedStore(): boolean {
    if (existsSync(this.legacyPinFile)) return true;
    const projects = join(this.dataDir, 'projects');
    return existsSync(projects) && readdirSync(projects).some((f) => f.endsWith('.json'));
  }

  /** Checks the PIN for a known device, or registers a new one (taking over the old shared store when it fits). */
  resolve(id: string, pin: string, name: string | undefined): Resolved {
    const known = this.load(id);
    if (known) {
      if (!(known.pin.isSet && known.pin.verify(pin))) return { ok: false, reason: 'bad-pin' };
      if (known.meta.pinShown !== pin) {
        known.meta.pinShown = pin; // fills in the PIN for devices registered before the server window showed PINs
        known.save();
      }
      return { ok: true, device: known, created: false, migrated: false };
    }
    if (!PIN_PATTERN.test(pin)) return { ok: false, reason: 'bad-pin' };
    if (readdirSync(this.root).length >= MAX_DEVICES) return { ok: false, reason: 'too-many' };

    const dir = join(this.root, id);
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const meta: DeviceMeta = { name: name ?? 'Device', createdAt: now, lastSeen: now, lastSync: null, pinShown: pin };

    let migrated = false;
    if (this.hasUnclaimedStore) {
      const legacy = existsSync(this.legacyPinFile) ? new PinStore(this.legacyPinFile) : undefined;
      if (!legacy || legacy.verify(pin)) {
        // Move (not copy) the old store into this device's folder.
        for (const part of ['pin.json', 'projects', 'older']) {
          const from = join(this.dataDir, part);
          if (existsSync(from)) renameSync(from, join(dir, part));
        }
        meta.migratedFromSharedStore = true;
        migrated = true;
      }
    }
    const device = new Device(id, dir, meta);
    if (!device.pin.isSet) device.pin.set(pin);
    device.save();
    this.cache.set(id, device);
    return { ok: true, device, created: true, migrated };
  }
}
