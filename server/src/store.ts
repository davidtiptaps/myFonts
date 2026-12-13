// Project backups on disk: data/projects/<id>.json holds the newest copy; whenever a copy is
// replaced (or an incoming one is older) the older one is kept in data/older/<id>-<updatedAt>.json.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Stamp {
  id: string;
  updatedAt: number;
}

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** Reads project.updatedAt out of a backup's JSON text; undefined when it isn't a project backup. */
export function stampOf(text: string): { id: string; updatedAt: number } | undefined {
  try {
    const b = JSON.parse(text) as { format?: unknown; project?: { id?: unknown; updatedAt?: unknown } };
    const p = b.project;
    if (b.format !== 'myfonts-backup') return undefined;
    if (!p || typeof p.id !== 'string' || typeof p.updatedAt !== 'number') return undefined;
    return { id: p.id, updatedAt: p.updatedAt };
  } catch {
    return undefined;
  }
}

export class ProjectStore {
  private readonly dir: string;
  private readonly older: string;
  private readonly snaps: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'projects');
    this.older = join(dataDir, 'older');
    this.snaps = join(dataDir, 'snapshots');
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.older, { recursive: true });
  }

  list(): Stamp[] {
    const out: Stamp[] = [];
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      const s = stampOf(readFileSync(join(this.dir, f), 'utf8'));
      if (s) out.push(s);
    }
    return out;
  }

  get(id: string): string | undefined {
    const f = join(this.dir, `${id}.json`);
    return existsSync(f) ? readFileSync(f, 'utf8') : undefined;
  }

  /** Stores an incoming copy. Returns which copy is now current and whether an older one was archived. */
  put(id: string, text: string, updatedAt: number): { current: 'incoming' | 'existing'; archived: boolean } {
    const file = join(this.dir, `${id}.json`);
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    const exStamp = existing ? stampOf(existing) : undefined;
    const write = (path: string, body: string): void => {
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, body);
      renameSync(tmp, path);
    };
    if (existing && exStamp && exStamp.updatedAt > updatedAt) {
      // The server already has something newer: keep it, archive the incoming (older) copy.
      write(join(this.older, `${id}-${updatedAt}.json`), text);
      return { current: 'existing', archived: true };
    }
    if (existing && exStamp && exStamp.updatedAt < updatedAt) write(join(this.older, `${id}-${exStamp.updatedAt}.json`), existing);
    write(file, text);
    return { current: 'incoming', archived: Boolean(existing && exStamp && exStamp.updatedAt < updatedAt) };
  }

  // ---- Backup snapshots: whole copies of projects/ so a deleted or damaged font can be brought back ----

  /** Snapshot folders, newest first. Names are the creation time in ms. */
  private snapNames(): string[] {
    if (!existsSync(this.snaps)) return [];
    return readdirSync(this.snaps).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a));
  }

  /**
   * Copies projects/ into snapshots/<now> unless the newest snapshot is younger than minGapMs (or there is
   * nothing to copy), then keeps only the newest MAX_SNAPSHOTS. Called before every delete (short gap, so a
   * run of deletes shares one snapshot) and before ordinary uploads (long gap).
   */
  snapshotIfDue(minGapMs: number, now = Date.now(), mustContain?: string): boolean {
    const files = readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    if (files.length === 0) return false;
    const newest = this.snapNames()[0];
    const covered = mustContain === undefined || (newest !== undefined && existsSync(join(this.snaps, newest, `${mustContain}.json`)));
    if (newest !== undefined && now - Number(newest) < minGapMs && covered) return false;
    const dest = join(this.snaps, String(now));
    mkdirSync(dest, { recursive: true });
    for (const f of files) copyFileSync(join(this.dir, f), join(dest, f));
    for (const old of this.snapNames().slice(MAX_SNAPSHOTS)) rmSync(join(this.snaps, old), { recursive: true, force: true });
    return true;
  }

  listSnapshots(): SnapshotInfo[] {
    return this.snapNames().map((name) => {
      const dir = join(this.snaps, name);
      const fonts: { id: string; name: string }[] = [];
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        try {
          const b = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { project?: { id?: string; name?: string } };
          fonts.push({ id: f.slice(0, -5), name: String(b.project?.name ?? f.slice(0, -5)) });
        } catch {
          /* unreadable file: skip */
        }
      }
      return { id: name, createdAt: Number(name), fonts };
    });
  }

  /** Brings back the fonts of a snapshot that the server no longer has. Returns their ids (never overwrites current fonts). */
  restoreSnapshot(snapId: string): string[] | undefined {
    if (!/^\d+$/.test(snapId)) return undefined;
    const dir = join(this.snaps, snapId);
    if (!existsSync(dir)) return undefined;
    const restored: string[] = [];
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json') || existsSync(join(this.dir, f))) continue;
      copyFileSync(join(dir, f), join(this.dir, f));
      restored.push(f.slice(0, -5));
    }
    return restored;
  }

  /** Removes a font from the live set (snapshotIfDue should have run first). */
  remove(id: string): boolean {
    const f = join(this.dir, `${id}.json`);
    if (!existsSync(f)) return false;
    unlinkSync(f);
    return true;
  }
}

export const MAX_SNAPSHOTS = 5;

export interface SnapshotInfo {
  id: string;
  createdAt: number;
  fonts: { id: string; name: string }[];
}
