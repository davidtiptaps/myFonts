// Hand-written OpenType tables. opentype.js (v2) can only write CFF fonts without
// kerning, so TrueType tables, name, OS/2, kern and GPOS are built here.

import { Writer } from './sfnt.ts';

/** Pair with glyph ids, value in font units (negative = tighter). */
export interface GidPair {
  left: number;
  right: number;
  value: number;
}

const clamp16 = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));

/** Legacy 'kern' table, format 0 (sorted pair list). */
export function makeKern(pairs: readonly GidPair[]): Uint8Array {
  const sorted = [...pairs].sort((a, b) => a.left - b.left || a.right - b.right);
  const n = sorted.length;
  const es = Math.floor(Math.log2(Math.max(1, n)));
  const sr = 6 * 2 ** es;
  const w = new Writer().u16(0).u16(1); // version 0, one subtable
  w.u16(0).u16(14 + 6 * n).u16(1); // subtable version, length, coverage = horizontal
  w.u16(n).u16(sr).u16(es).u16(6 * n - sr);
  for (const p of sorted) w.u16(p.left).u16(p.right).i16(clamp16(p.value));
  return w.done();
}

/**
 * GPOS with one 'kern' feature: a PairPos format 1 subtable (glyph pair lists).
 * Layout: header → ScriptList (DFLT, latn → default LangSys → feature 0) →
 * FeatureList (kern → lookup 0) → LookupList (type 2, one subtable).
 * All offsets are 16-bit and relative to the table that holds them.
 */
export function makeGpos(pairs: readonly GidPair[]): Uint8Array {
  const byLeft = new Map<number, GidPair[]>();
  for (const p of pairs) (byLeft.get(p.left) ?? byLeft.set(p.left, []).get(p.left))?.push(p);
  const lefts = [...byLeft.keys()].sort((a, b) => a - b);

  // --- PairPos subtable
  const sub = new Writer();
  const setSizes = lefts.map((l) => 2 + 4 * (byLeft.get(l)?.length ?? 0));
  const headLen = 10 + 2 * lefts.length;
  sub.u16(1).u16(headLen + setSizes.reduce((a, b) => a + b, 0)); // posFormat, coverage offset (after the sets)
  sub.u16(0x0004).u16(0).u16(lefts.length); // valueFormat1 = XAdvance, valueFormat2 = none
  let off = headLen;
  for (const s of setSizes) { sub.u16(off); off += s; }
  for (const l of lefts) {
    const set = (byLeft.get(l) ?? []).sort((a, b) => a.right - b.right);
    sub.u16(set.length);
    for (const p of set) sub.u16(p.right).i16(clamp16(p.value));
  }
  sub.u16(1).u16(lefts.length); // coverage format 1
  for (const l of lefts) sub.u16(l);
  const subtable = sub.done();

  // --- Lookup, LookupList
  const lookup = new Writer().u16(2).u16(0).u16(1).u16(8).done(); // type 2, flags 0, 1 subtable at +8
  const lookupList = new Writer().u16(1).u16(4).raw(lookup).raw(subtable);
  // The subtable offset is relative to the Lookup (8 = size of the Lookup header incl. offset array).
  const lookupListBytes = lookupList.done();
  // Lookup header is 8 bytes long (type, flag, count, one offset) → subtable follows at +8.

  // --- Feature list: one 'kern' feature using lookup 0
  const feature = new Writer().u16(0).u16(1).u16(0).done();
  const featureList = new Writer().u16(1).tag('kern').u16(8).raw(feature).done();

  // --- Script list: DFLT and latn share the same shape
  const langSys = new Writer().u16(0).u16(0xffff).u16(1).u16(0).done();
  const script = new Writer().u16(4).u16(0).raw(langSys).done(); // defaultLangSys at +4, no other langs
  const scriptList = new Writer().u16(2).tag('DFLT').u16(14).tag('latn').u16(14 + script.length).raw(script).raw(script).done();

  const headerLen = 10;
  const scriptOff = headerLen;
  const featureOff = scriptOff + scriptList.length;
  const lookupOff = featureOff + featureList.length;
  return new Writer().u16(1).u16(0).u16(scriptOff).u16(featureOff).u16(lookupOff).raw(scriptList).raw(featureList).raw(lookupListBytes).done();
}

// ------------------------------------------------------------------ name table

export interface NameRecords {
  [nameId: number]: string | undefined;
}

/** 'name' table, format 0, Windows Unicode BMP (3,1,0x409) only. Empty strings are skipped. */
export function makeName(names: NameRecords): Uint8Array {
  const entries = Object.entries(names)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => ({ id: Number(k), text: v as string }))
    .sort((a, b) => a.id - b.id);
  const storage = new Writer();
  const recs = new Writer();
  for (const e of entries) {
    const start = storage.length;
    for (let i = 0; i < e.text.length; i++) storage.u16(e.text.charCodeAt(i)); // UTF-16 code units, big-endian
    recs.u16(3).u16(1).u16(0x409).u16(e.id).u16(storage.length - start).u16(start);
  }
  return new Writer().u16(0).u16(entries.length).u16(6 + 12 * entries.length).raw(recs.done()).raw(storage.done()).done();
}

// ----------------------------------------------------------------- OS/2 and post

export interface Os2Input {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
  xAvgCharWidth: number;
  yMin: number;
  yMax: number;
  firstChar: number;
  lastChar: number;
  bold: boolean;
  italic: boolean;
  hasKerning: boolean;
}

/** OS/2 version 4 (96 bytes). Uses typo metrics (fsSelection bit 7) so line spacing follows hhea. */
export function makeOs2(o: Os2Input): Uint8Array {
  const sel = (o.italic ? 1 : 0) | (o.bold ? 32 : 0) | (!o.bold && !o.italic ? 64 : 0) | 128;
  const em = o.unitsPerEm;
  const w = new Writer();
  w.u16(4).i16(o.xAvgCharWidth).u16(o.bold ? 700 : 400).u16(5).u16(0); // version, avg width, weight, width class, fsType
  w.i16(Math.round(em * 0.65)).i16(Math.round(em * 0.7)).i16(0).i16(Math.round(em * 0.14)); // subscript size/offset
  w.i16(Math.round(em * 0.65)).i16(Math.round(em * 0.7)).i16(0).i16(Math.round(em * 0.48)); // superscript
  w.i16(Math.round(em * 0.05)).i16(Math.round(em * 0.26)).i16(0); // strikeout size/pos, family class
  w.raw([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // panose: any
  w.u32(1).u32(0).u32(0).u32(0); // ulUnicodeRange: Basic Latin
  w.tag('MYFT').u16(sel).u16(o.firstChar).u16(o.lastChar);
  w.i16(o.ascender).i16(o.descender).i16(0);
  w.u16(Math.max(o.ascender, o.yMax)).u16(Math.max(-o.descender, -o.yMin, 0));
  w.u32(1).u32(0); // code page range: Latin 1
  w.i16(o.xHeight).i16(o.capHeight).u16(0).u16(32).u16(o.hasKerning ? 2 : 1);
  return w.done();
}

/** post version 3: no glyph names stored (smallest valid form). */
export function makePost(underlinePosition: number, underlineThickness: number): Uint8Array {
  return new Writer().u32(0x00030000).u32(0).i16(underlinePosition).i16(underlineThickness).u32(0).u32(0).u32(0).u32(0).u32(0).done();
}
