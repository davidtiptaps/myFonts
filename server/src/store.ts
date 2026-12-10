// Project backups on disk: data/projects/<id>.json holds the newest copy; whenever a copy is
// replaced (or an incoming one is older) the older one is kept in data/older/<id>-<updatedAt>.json.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'projects');
    this.older = join(dataDir, 'older');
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
}
