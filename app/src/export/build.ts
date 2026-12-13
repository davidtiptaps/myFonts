// Build a .ttf or .otf from a project and its glyphs.
//
// TrueType: tables written by hand (tables.ts) with quadratic outlines from outline.ts.
// OpenType/CFF: opentype.js writes the CFF font (cubic outlines), then we re-assemble
// it with our own name/OS/2 tables and add kern + GPOS, which it cannot write.

import opentype from 'opentype.js';
import type { Glyph } from '../editor/types.ts';
import type { FontMeta, KernPair, Project } from '../library/model.ts';
import { glyphLoops, toContours, trueTypeContours, type TtPoint } from './outline.ts';
import { assemble, readTables, Writer, type Tables } from './sfnt.ts';
import { makeGpos, makeGsub, makeKern, makeName, makeOs2, makePost, type GidPair } from './tables.ts';
import { ORDINAL_PAIRS, SUP_LETTERS, supLift, supLoops } from './ordinals.ts';

export type FontFormat = 'ttf' | 'otf';

/** Adobe Glyph List names for the non-alphanumeric characters in GLYPH_SET. */
const PUNCT_NAMES: Record<string, string> = {
  ' ': 'space', '.': 'period', ',': 'comma', ';': 'semicolon', ':': 'colon', '!': 'exclam', '?': 'question', "'": 'quotesingle',
  '"': 'quotedbl', '-': 'hyphen', _: 'underscore', '(': 'parenleft', ')': 'parenright', '[': 'bracketleft', ']': 'bracketright',
  '{': 'braceleft', '}': 'braceright', '/': 'slash', '@': 'at', '&': 'ampersand', '#': 'numbersign', '%': 'percent', '+': 'plus',
  '=': 'equal', '*': 'asterisk', $: 'dollar',
  '~': 'asciitilde', '\\': 'backslash', '€': 'Euro', '^': 'asciicircum', '<': 'less', '>': 'greater', '©': 'copyright',
};
const DIGIT_NAMES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

export function glyphName(ch: string): string {
  if (/[A-Za-z]/.test(ch)) return ch;
  if (/[0-9]/.test(ch)) return DIGIT_NAMES[Number(ch)] ?? ch;
  return PUNCT_NAMES[ch] ?? `uni${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Remove characters that are not allowed in a PostScript name. */
export function psName(family: string, style: string): string {
  const clean = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '');
  return `${clean(family) || 'Font'}-${clean(style) || 'Regular'}`.slice(0, 63);
}

export function exportFileName(project: Project, format: FontFormat): string {
  const clean = `${project.name} ${project.style}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean || 'Font'}.${format}`;
}

// ------------------------------------------------------------------- font model

export interface ExportGlyph {
  name: string;
  /** Code point, or undefined for .notdef. */
  code: number | undefined;
  advance: number;
  loops: ReturnType<typeof glyphLoops>;
}

/** .notdef: a hollow box, like most fonts. Returned as node loops (outer CCW, inner CW). */
function notdefLoops(p: Project): ReturnType<typeof glyphLoops> {
  const w = Math.round(p.unitsPerEm * 0.5);
  const x0 = Math.round(w * 0.1);
  const x1 = w - x0;
  const y0 = 0;
  const y1 = p.capHeight;
  const t = Math.round(p.unitsPerEm * 0.05);
  const rect = (a: number, b: number, c: number, d: number, ccw: boolean) => {
    const pts = ccw ? [[a, b], [c, b], [c, d], [a, d]] : [[a, b], [a, d], [c, d], [c, b]];
    return pts.map(([x, y]) => ({ x: x as number, y: y as number, ix: x as number, iy: y as number, ox: x as number, oy: y as number, smooth: false }));
  };
  return [rect(x0, y0, x1, y1, true), rect(x0 + t, y0 + t, x1 - t, y1 - t, false)];
}

/** Glyphs that go in the font: .notdef, then every glyph with ink (and space, which is always included). */
export function collectGlyphs(project: Project, glyphs: readonly Glyph[]): ExportGlyph[] {
  const out: ExportGlyph[] = [{ name: '.notdef', code: undefined, advance: Math.round(project.unitsPerEm * 0.5), loops: notdefLoops(project) }];
  const sorted = [...glyphs].sort((a, b) => a.char.codePointAt(0)! - b.char.codePointAt(0)!);
  for (const g of sorted) {
    const loops = glyphLoops(g);
    if (loops.length === 0 && g.char !== ' ') continue;
    out.push({ name: glyphName(g.char), code: g.char.codePointAt(0) as number, advance: Math.max(0, Math.round(g.advanceWidth)), loops });
  }
  // Space (U+0020) and no-break space (U+00A0) are ALWAYS exported, even if the user never opened or drew the space
  // glyph; otherwise the OS finds no cmap entry and shows .notdef (a box) for every space. They have no contours.
  // A missing or zero advance falls back to a quarter em.
  const defaultSpace = Math.round(project.unitsPerEm * 0.25);
  let space = out.find((g) => g.code === 0x20);
  if (!space) {
    space = { name: 'space', code: 0x20, advance: defaultSpace, loops: [] };
    out.push(space);
  }
  if (space.advance <= 0) space.advance = defaultSpace;
  if (space.loops.length > 0) space.loops = []; // a space never has ink
  if (!out.some((g) => g.code === 0xa0)) out.push({ name: 'uni00A0', code: 0xa0, advance: space.advance, loops: [] });
  // cmap segments must be in ascending code order (.notdef, with no code, stays first).
  out.sort((a, b) => (a.code ?? -1) - (b.code ?? -1));
  return out;
}

/**
 * Automatic ordinals: append a superscript variant (name `s.sups`, no code point) of each of s t n d r h that
 * was drawn, and return the GSUB table that swaps them in after a digit (calt + ordn). Mutates `list`
 * (only appends, so existing glyph ids do not change). Returns undefined when no rule can fire.
 */
export function addOrdinals(project: Project, list: ExportGlyph[]): Uint8Array | undefined {
  const gidOf = new Map<string, number>();
  list.forEach((g, i) => { if (g.code !== undefined) gidOf.set(String.fromCodePoint(g.code), i); });
  const digits = [...'0123456789'].flatMap((d) => { const i = gidOf.get(d); return i !== undefined && (list[i]?.loops.length ?? 0) > 0 ? [i] : []; });
  const lift = supLift(project.capHeight);
  const letters = new Map<string, readonly [number, number]>();
  for (const ch of SUP_LETTERS) {
    const i = gidOf.get(ch);
    const g = i === undefined ? undefined : list[i];
    if (i === undefined || !g || g.loops.length === 0) continue;
    list.push({ name: `${g.name}.sups`, code: undefined, advance: Math.round(g.advance * 0.6), loops: supLoops(g.loops, lift) });
    letters.set(ch, [i, list.length - 1]);
  }
  const gsub = makeGsub(digits, letters, ORDINAL_PAIRS);
  if (!gsub) {
    // Nothing can fire: do not leave unused glyphs behind.
    list.length = list.length - letters.size;
  }
  return gsub ?? undefined;
}

function gidPairs(list: readonly ExportGlyph[], kerning: readonly KernPair[] | undefined): GidPair[] {
  const gid = new Map<string, number>();
  list.forEach((g, i) => { if (g.code !== undefined) gid.set(String.fromCodePoint(g.code), i); });
  const out: GidPair[] = [];
  for (const k of kerning ?? []) {
    const l = gid.get(k.left);
    const r = gid.get(k.right);
    if (l !== undefined && r !== undefined && k.value !== 0) out.push({ left: l, right: r, value: k.value });
  }
  return out;
}

// ----------------------------------------------------------------------- names

const RIBBI = new Set(['Regular', 'Bold', 'Italic', 'Bold Italic']);

function nameRecords(p: Project, meta: FontMeta): Record<number, string | undefined> {
  const style = p.style.trim() || 'Regular';
  const ribbi = RIBBI.has(style);
  const family = ribbi ? p.name : `${p.name} ${style}`;
  const version = meta.version?.trim() || '1.000';
  return {
    0: meta.copyright,
    1: family,
    2: ribbi ? style : 'Regular',
    3: `${version};${psName(p.name, style)}`,
    4: `${p.name} ${style}`.trim(),
    5: /^version/i.test(version) ? version : `Version ${version}`,
    6: psName(p.name, style),
    8: meta.manufacturer,
    9: meta.designer,
    10: meta.description,
    12: meta.designerUrl,
    13: meta.license,
    14: meta.licenseUrl,
    // Typographic family/subfamily keep the real names when the style isn't one of the four basic ones.
    16: ribbi ? undefined : p.name,
    17: ribbi ? undefined : style,
  };
}

/** Parse "1.5" or "Version 2.001;..." into a 16.16 fixed number for head.fontRevision. */
function revisionFixed(meta: FontMeta): number {
  const m = /(\d+)(?:\.(\d+))?/.exec(meta.version ?? '');
  const major = m ? Number(m[1]) : 1;
  const minor = m?.[2] ? Number(`0.${m[2]}`) : 0;
  return Math.round((major + minor) * 65536) >>> 0;
}

// ---------------------------------------------------------------- TrueType build

interface Bounds { xMin: number; yMin: number; xMax: number; yMax: number }

function boundsOf(contours: TtPoint[][]): Bounds {
  let b: Bounds | null = null;
  for (const c of contours) for (const p of c) {
    b = b ? { xMin: Math.min(b.xMin, p.x), yMin: Math.min(b.yMin, p.y), xMax: Math.max(b.xMax, p.x), yMax: Math.max(b.yMax, p.y) } : { xMin: p.x, yMin: p.y, xMax: p.x, yMax: p.y };
  }
  return b ?? { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
}

/** One simple glyph record. Flag 0x40 (OVERLAP_SIMPLE) tells rasterizers contours may overlap (monoline strokes do). */
function glyfRecord(contours: TtPoint[][], b: Bounds): Uint8Array {
  const w = new Writer().i16(contours.length).i16(b.xMin).i16(b.yMin).i16(b.xMax).i16(b.yMax);
  let end = -1;
  for (const c of contours) { end += c.length; w.u16(end); }
  w.u16(0); // no instructions
  const pts = contours.flat();
  const flags: number[] = [];
  const xs = new Writer();
  const ys = new Writer();
  let px = 0;
  let py = 0;
  pts.forEach((p, i) => {
    const dx = p.x - px;
    const dy = p.y - py;
    // Always 16-bit deltas; a zero delta uses the "same as previous" flag and stores nothing.
    flags.push((p.on ? 1 : 0) | (dx === 0 ? 0x10 : 0) | (dy === 0 ? 0x20 : 0) | (i === 0 ? 0x40 : 0));
    if (dx !== 0) xs.i16(dx);
    if (dy !== 0) ys.i16(dy);
    px = p.x;
    py = p.y;
  });
  return w.raw(flags).raw(xs.done()).raw(ys.done()).done();
}

function cmap4(list: readonly ExportGlyph[]): Uint8Array {
  // One segment per character (all are in the BMP), plus the mandatory 0xFFFF terminator.
  const segs = list.flatMap((g, i) => (g.code !== undefined && g.code < 0xffff ? [{ code: g.code, gid: i }] : []));
  const n = segs.length + 1;
  const es = Math.floor(Math.log2(n));
  const sr = 2 * 2 ** es;
  const w = new Writer().u16(4).u16(16 + 8 * n).u16(0).u16(n * 2).u16(sr).u16(es).u16(n * 2 - sr);
  for (const s of segs) w.u16(s.code);
  w.u16(0xffff).u16(0);
  for (const s of segs) w.u16(s.code);
  w.u16(0xffff);
  for (const s of segs) w.u16((s.gid - s.code) & 0xffff);
  w.u16(1);
  for (let i = 0; i < n; i++) w.u16(0); // idRangeOffset
  const sub = w.done();
  return new Writer().u16(0).u16(1).u16(3).u16(1).u32(12).raw(sub).done();
}

function ttfTables(p: Project, list: readonly ExportGlyph[], kerning: readonly GidPair[], meta: FontMeta, gsub?: Uint8Array): Tables {
  const upm = p.unitsPerEm;
  const shaped = list.map((g) => {
    const contours = trueTypeContours(g.loops);
    return { g, contours, b: boundsOf(contours) };
  });
  // glyf + loca (long offsets, each record padded to 4 bytes).
  const glyf = new Writer();
  const loca = new Writer();
  for (const s of shaped) {
    loca.u32(glyf.length);
    if (s.contours.length > 0) {
      const rec = glyfRecord(s.contours, s.b);
      glyf.raw(rec);
      while (glyf.length % 4) glyf.u8(0);
    }
  }
  loca.u32(glyf.length);

  const all = shaped.map((s) => s.b);
  const inked = shaped.filter((s) => s.contours.length > 0);
  const xMin = Math.min(0, ...inked.map((s) => s.b.xMin));
  const yMin = Math.min(0, ...inked.map((s) => s.b.yMin));
  const xMax = Math.max(0, ...inked.map((s) => s.b.xMax));
  const yMax = Math.max(0, ...inked.map((s) => s.b.yMax));
  const advMax = Math.max(...list.map((g) => g.advance));
  const minLsb = Math.min(...shaped.map((s) => (s.contours.length ? s.b.xMin : 0)));
  const minRsb = Math.min(...shaped.map((s) => (s.contours.length ? s.g.advance - s.b.xMax : s.g.advance)));
  const xMaxExtent = Math.max(...shaped.map((s) => (s.contours.length ? s.b.xMax : 0)));
  void all;

  const style = p.style.toLowerCase();
  const bold = /\bbold\b/.test(style);
  const italic = /\b(italic|oblique)\b/.test(style);
  const now = Math.floor(Date.now() / 1000) + 2082844800; // seconds since 1904-01-01
  const created = Math.floor(p.createdAt / 1000) + 2082844800;

  const head = new Writer().u32(0x00010000).u32(revisionFixed(meta)).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(upm).i64(created).i64(now);
  head.i16(xMin).i16(yMin).i16(xMax).i16(yMax).u16((bold ? 1 : 0) | (italic ? 2 : 0)).u16(8).i16(2).i16(1).i16(0);

  const hhea = new Writer().u32(0x00010000).i16(p.ascender).i16(p.descender).i16(0).u16(advMax).i16(minLsb).i16(minRsb).i16(xMaxExtent);
  hhea.i16(1).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).u16(list.length);

  const maxPoints = Math.max(0, ...shaped.map((s) => s.contours.reduce((a, c) => a + c.length, 0)));
  const maxContours = Math.max(0, ...shaped.map((s) => s.contours.length));
  const maxp = new Writer().u32(0x00010000).u16(list.length).u16(maxPoints).u16(maxContours).u16(0).u16(0).u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);

  const hmtx = new Writer();
  for (const s of shaped) hmtx.u16(s.g.advance).i16(s.contours.length ? s.b.xMin : 0);

  const codes = list.flatMap((g) => (g.code === undefined ? [] : [g.code]));
  const widths = list.slice(1).map((g) => g.advance);
  const os2 = makeOs2({
    unitsPerEm: upm, ascender: p.ascender, descender: p.descender, capHeight: p.capHeight, xHeight: p.xHeight,
    xAvgCharWidth: widths.length ? Math.round(widths.reduce((a, b) => a + b, 0) / widths.length) : Math.round(upm / 2),
    yMin, yMax, firstChar: Math.min(...codes, 0xffff), lastChar: Math.min(Math.max(...codes, 0), 0xffff), bold, italic, hasKerning: kerning.length > 0,
  });

  const t: Tables = new Map<string, Uint8Array>([
    ['head', head.done()], ['hhea', hhea.done()], ['maxp', maxp.done()], ['hmtx', hmtx.done()], ['cmap', cmap4(list)],
    ['glyf', glyf.done()], ['loca', loca.done()], ['OS/2', os2], ['post', makePost(-Math.round(upm * 0.1), Math.round(upm * 0.05))],
    ['name', makeName(nameRecords(p, meta))],
  ]);
  addKerning(t, kerning, gsub);
  return t;
}

function addKerning(t: Tables, kerning: readonly GidPair[], gsub?: Uint8Array): void {
  if (gsub) t.set('GSUB', gsub);
  if (kerning.length === 0) return;
  t.set('kern', makeKern(kerning));
  t.set('GPOS', makeGpos(kerning));
}

// ------------------------------------------------------------------- CFF build

function otfTables(p: Project, list: readonly ExportGlyph[], kerning: readonly GidPair[], meta: FontMeta, gsub?: Uint8Array): Tables {
  const style = p.style.trim() || 'Regular';
  const glyphs = list.map((g) => {
    const path = new opentype.Path();
    for (const c of toContours(g.loops, false)) {
      path.moveTo(c.start.x, c.start.y);
      for (const [, p1, p2, p3] of c.cubics) path.curveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      path.close();
    }
    return new opentype.Glyph({ name: g.name, ...(g.code !== undefined ? { unicode: g.code } : {}), advanceWidth: g.advance, path });
  });
  const font = new opentype.Font({
    familyName: p.name, styleName: style, unitsPerEm: p.unitsPerEm, ascender: p.ascender, descender: p.descender, glyphs,
  });
  const t = readTables(font.toArrayBuffer());
  const lower = style.toLowerCase();
  const bold = /\bbold\b/.test(lower);
  const italic = /\b(italic|oblique)\b/.test(lower);
  // hhea: keep opentype.js values but force lineGap 0 (they derive from the same metrics).
  const head = t.get('head');
  if (head) {
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    dv.setUint16(44, (bold ? 1 : 0) | (italic ? 2 : 0)); // macStyle
    dv.setUint32(4, revisionFixed(meta));
    dv.setUint32(8, 0); // checkSumAdjustment is recomputed by assemble()
  }
  const codes = list.flatMap((g) => (g.code === undefined ? [] : [g.code]));
  const widths = list.slice(1).map((g) => g.advance);
  t.set('OS/2', makeOs2({
    unitsPerEm: p.unitsPerEm, ascender: p.ascender, descender: p.descender, capHeight: p.capHeight, xHeight: p.xHeight,
    xAvgCharWidth: widths.length ? Math.round(widths.reduce((a, b) => a + b, 0) / widths.length) : Math.round(p.unitsPerEm / 2),
    yMin: p.descender, yMax: p.ascender, firstChar: Math.min(...codes, 0xffff), lastChar: Math.min(Math.max(...codes, 0), 0xffff),
    bold, italic, hasKerning: kerning.length > 0,
  }));
  t.set('name', makeName(nameRecords(p, meta)));
  t.delete('ltag'); // only referenced by opentype.js's own name table
  addKerning(t, kerning, gsub);
  return t;
}

/** Build the font file bytes. Throws if there is nothing to export. */
export function buildFont(project: Project, glyphs: readonly Glyph[], format: FontFormat): Uint8Array {
  const list = collectGlyphs(project, glyphs);
  if (!list.some((g) => g.loops.length > 0 && g.code !== undefined)) throw new Error('Draw at least one glyph before exporting.');
  const meta = project.meta ?? {};
  const pairs = gidPairs(list, project.kerning); // before addOrdinals: kerning only uses coded glyphs
  const gsub = addOrdinals(project, list);
  return assemble(format === 'ttf' ? ttfTables(project, list, pairs, meta, gsub) : otfTables(project, list, pairs, meta, gsub), format);
}
