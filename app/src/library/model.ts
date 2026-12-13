// Project model and pure helpers for the library. No DOM or IndexedDB here so
// everything in this file is unit-testable in Node.

/** Every glyph a project contains, in grid order. Space is last. */
export const GLYPH_SET: readonly string[] = [
  ...range('A', 'Z'),
  ...range('a', 'z'),
  ...range('0', '9'),
  ...`.,;:!?'"-_()[]{}/@&#%+=*$`,
  ...'~\\€^<>©',
  ' ',
];

function range(from: string, to: string): string[] {
  const out: string[] = [];
  for (let c = from.charCodeAt(0); c <= to.charCodeAt(0); c++) out.push(String.fromCharCode(c));
  return out;
}

/** A font project as stored in IndexedDB (`projects` store). Glyph outlines live in the `glyphs` store. */
export interface Project {
  id: string;
  name: string;
  style: string;
  /** Font units per em. The OpenType spec allows 16..16384; 1000 (CFF) and 2048 (TrueType) are common. */
  unitsPerEm: number;
  ascender: number;
  /** Negative: distance below the baseline. */
  descender: number;
  capHeight: number;
  xHeight: number;
  createdAt: number;
  updatedAt: number;
  /** Number of glyphs with at least one outline. Kept current by the editor. */
  glyphCount: number;
  /** Font name-table fields entered on the Export page. */
  meta?: FontMeta;
  /** Kerning pairs (font units, negative = tighter). Applied in the preview and written to kern/GPOS on export. */
  kerning?: KernPair[];
}

export interface FontMeta {
  version?: string;
  copyright?: string;
  designer?: string;
  designerUrl?: string;
  manufacturer?: string;
  description?: string;
  license?: string;
  licenseUrl?: string;
}

export interface KernPair {
  left: string;
  right: string;
  value: number;
}

/** Return a new pair list with (left, right) set to `value`; a value of 0 removes the pair. Sorted for stable display. */
/** Glyphs shown as drawn on a font card: stored ink count plus the space, which is always done. */
export function drawnTotal(p: Pick<Project, 'glyphCount'>): number {
  return p.glyphCount + 1;
}

export function withKern(pairs: readonly KernPair[] | undefined, left: string, right: string, value: number): KernPair[] {
  const rest = (pairs ?? []).filter((k) => !(k.left === left && k.right === right));
  const v = Math.round(value);
  if (v !== 0) rest.push({ left, right, value: v });
  return rest.sort((a, b) => a.left.localeCompare(b.left) || a.right.localeCompare(b.right));
}

/** Kerning lookup for the preview: a Map keyed "left right" → value. */
export function kernMap(pairs: readonly KernPair[] | undefined): Map<string, number> {
  return new Map((pairs ?? []).map((k) => [k.left + k.right, k.value]));
}

export interface NewProjectInput {
  name: string;
  style?: string;
  unitsPerEm?: number;
}

export const DEFAULT_UPM = 1000;
export const MIN_UPM = 16;
export const MAX_UPM = 16384;
export const MAX_NAME_LENGTH = 64;

/** Trim, collapse inner whitespace and cap the length of a user-entered name. */
export function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH).trim();
}

/** Parse a units-per-em entry; returns null when it is not an integer in the allowed range. */
export function parseUpm(raw: string | number): number | null {
  const n = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isInteger(n) || n < MIN_UPM || n > MAX_UPM) return null;
  return n;
}

/**
 * Default vertical metrics as fractions of the em. These are typical Latin
 * proportions (ascender 80%, descender 20%, cap height 70%, x-height 50%);
 * ascender minus descender equals the em, so line spacing starts neutral.
 */
export function metricsForUpm(upm: number): Pick<Project, 'ascender' | 'descender' | 'capHeight' | 'xHeight'> {
  return {
    ascender: Math.round(upm * 0.8),
    descender: -Math.round(upm * 0.2),
    capHeight: Math.round(upm * 0.7),
    xHeight: Math.round(upm * 0.5),
  };
}

/** Return `base`, or `base 2`, `base 3`, ... so the name is unique (case-insensitive). */
export function uniqueName(base: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Name for a duplicate: "Name Copy", then "Name Copy 2", ... */
export function duplicateName(name: string, existing: readonly string[]): string {
  const stem = name.replace(/ Copy(?: \d+)?$/, '');
  return uniqueName(`${stem} Copy`, existing);
}

export function createProject(input: NewProjectInput, id: string, now: number, existingNames: readonly string[]): Project {
  const upm = input.unitsPerEm ?? DEFAULT_UPM;
  if (parseUpm(upm) === null) throw new RangeError(`unitsPerEm must be an integer from ${MIN_UPM} to ${MAX_UPM}`);
  const name = uniqueName(normalizeName(input.name) || 'Untitled', existingNames);
  return {
    id,
    name,
    style: normalizeName(input.style ?? '') || 'Regular',
    unitsPerEm: upm,
    ...metricsForUpm(upm),
    createdAt: now,
    updatedAt: now,
    glyphCount: 0,
  };
}

/** Most recently edited first; ties broken by name so the order is stable. */
export function sortProjects(projects: readonly Project[]): Project[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

/**
 * Short "last edited" label in the style of Files/Notes:
 * today → time, yesterday → "Yesterday", within a week → weekday, else a short date.
 */
export function formatUpdated(ts: number, now: number, locale?: string): string {
  const d = new Date(ts);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const dayMs = 86_400_000;
  const startOfDay = new Date(d);
  startOfDay.setHours(0, 0, 0, 0);
  const daysAgo = Math.round((startOfToday.getTime() - startOfDay.getTime()) / dayMs);
  if (daysAgo <= 0) return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo < 7) return d.toLocaleDateString(locale, { weekday: 'long' });
  return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Random id. Uses randomUUID where available (secure contexts), else getRandomValues (works over plain HTTP too). */
export function makeId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
