// Resume after an update: before the page reloads into a new build we remember which screens
// were open (library > font > glyph / preview / export...) and flush unsaved work; on the next
// start main.ts reads the note once and re-opens the same screens.

/** One screen in the navigation stack, described by plain data so it survives a reload. */
export interface Route {
  kind: 'grid' | 'editor' | 'preview' | 'export' | 'kerning';
  projectId: string;
  /** Glyph index (editor only). */
  index?: number;
  /** Scroll offset of the page, restored best-effort. */
  scroll?: number;
}

const KEY = 'myfonts.resume';
/** A note older than this is stale (e.g. the update failed) and is ignored. */
const MAX_AGE_MS = 10 * 60_000;

// --- flush registry: screens with unsaved work register a function that writes it out. ---
const flushers = new Set<() => Promise<void> | void>();

/** Register a save function; returns the unregister function. */
export function registerFlush(fn: () => Promise<void> | void): () => void {
  flushers.add(fn);
  return () => flushers.delete(fn);
}

/** Awaits every registered save (never throws). */
export async function flushAll(): Promise<void> {
  await Promise.all([...flushers].map(async (f) => { try { await f(); } catch { /* keep going */ } }));
}

export function saveResume(routes: Route[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), routes }));
  } catch {
    // Storage full: we just won't restore the screen.
  }
}

export function clearResume(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Reads and removes the note; returns [] when there is none or it is stale. */
export function consumeResume(): Route[] {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    if (!raw) return [];
    const v = JSON.parse(raw) as { at?: number; routes?: Route[] };
    if (typeof v.at !== 'number' || Date.now() - v.at > MAX_AGE_MS || !Array.isArray(v.routes)) return [];
    return v.routes.filter((r) => r && typeof r.projectId === 'string' && ['grid', 'editor', 'preview', 'export', 'kerning'].includes(r.kind));
  } catch {
    return [];
  }
}
