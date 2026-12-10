import { describe, expect, it } from 'vitest';
import { assemble, checksum, readTables, Writer, type Tables } from './sfnt.ts';
import { makeGpos, makeKern, makeName, makeOs2, makePost } from './tables.ts';
import { glyphLoops } from './outline.ts';
import { node } from '../editor/types.ts';
import { newDrawingLayer } from '../layers/model.ts';

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

describe('sfnt container', () => {
  it('checksum sums big-endian words and zero-pads the tail', () => {
    expect(checksum(new Uint8Array([0, 0, 0, 1, 0, 0, 0, 2]))).toBe(3);
    expect(checksum(new Uint8Array([1]))).toBe(0x01000000);
    expect(checksum(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 2]))).toBe(1); // wraps mod 2^32
  });

  it('assemble then readTables round-trips, with aligned offsets and the head checksum fixed up', () => {
    const head = new Uint8Array(54);
    const tables: Tables = new Map([
      ['head', head],
      ['abcd', new Uint8Array([1, 2, 3, 4, 5])],
      ['zzzz', new Uint8Array([9])],
    ]);
    const file = assemble(tables, 'ttf');
    expect(file.length % 4).toBe(0);
    expect(checksum(file)).toBe(0xb1b0afba);
    const back = readTables(file);
    expect([...back.keys()]).toEqual(['abcd', 'head', 'zzzz']); // sorted by tag
    expect([...(back.get('abcd') as Uint8Array)]).toEqual([1, 2, 3, 4, 5]);
    expect(dv(file).getUint32(0)).toBe(0x00010000);
    expect(dv(assemble(tables, 'otf')).getUint32(0)).toBe(0x4f54544f);
  });

  it('Writer writes big-endian values', () => {
    const b = new Writer().u8(1).u16(0x0203).i16(-2).u32(0x04050607).tag('AB').done();
    expect([...b]).toEqual([1, 2, 3, 0xff, 0xfe, 4, 5, 6, 7, 0x41, 0x42, 32, 32]);
  });
});

describe('hand-written tables', () => {
  it('kern format 0 is sorted with correct counts and clamps values', () => {
    const t = makeKern([{ left: 5, right: 2, value: -50 }, { left: 1, right: 9, value: 99999 }, { left: 1, right: 3, value: -10 }]);
    const v = dv(t);
    expect(v.getUint16(2)).toBe(1); // one subtable
    expect(v.getUint16(6)).toBe(14 + 6 * 3); // subtable length
    expect(v.getUint16(10)).toBe(3); // pair count
    const pair = (i: number) => [v.getUint16(18 + 6 * i), v.getUint16(20 + 6 * i), v.getInt16(22 + 6 * i)];
    expect(pair(0)).toEqual([1, 3, -10]);
    expect(pair(1)).toEqual([1, 9, 32767]);
    expect(pair(2)).toEqual([5, 2, -50]);
  });

  it('GPOS has a version 1.0 header and offsets inside the table', () => {
    const t = makeGpos([{ left: 1, right: 2, value: -30 }, { left: 3, right: 4, value: -20 }]);
    const v = dv(t);
    expect(v.getUint32(0)).toBe(0x00010000);
    for (const at of [4, 6, 8]) expect(v.getUint16(at)).toBeLessThan(t.length);
  });

  it('name table stores UTF-16 strings and skips empties', () => {
    const t = makeName({ 1: 'Hi', 2: '', 4: 'Ünï' });
    const v = dv(t);
    expect(v.getUint16(2)).toBe(2); // count
    const storage = v.getUint16(4);
    expect(v.getUint16(6 + 6)).toBe(1); // first record: name id 1
    expect(v.getUint16(storage)).toBe('H'.charCodeAt(0));
    expect(v.getUint16(6 + 12 + 6)).toBe(4);
    expect(v.getUint16(6 + 12 + 8)).toBe(6); // 3 chars * 2 bytes
  });

  it('OS/2 is version 4, 96 bytes, flags bold/italic and kerning', () => {
    const base = { unitsPerEm: 1000, ascender: 800, descender: -200, capHeight: 700, xHeight: 500, xAvgCharWidth: 450, yMin: -220, yMax: 820, firstChar: 32, lastChar: 126, italic: false, hasKerning: true };
    const reg = makeOs2({ ...base, bold: false });
    expect(reg.length).toBe(96);
    expect(dv(reg).getUint16(0)).toBe(4);
    expect(dv(reg).getUint16(4)).toBe(400);
    expect(dv(reg).getUint16(62) & 64).toBe(64); // REGULAR bit
    const bold = makeOs2({ ...base, bold: true, italic: true });
    expect(dv(bold).getUint16(4)).toBe(700);
    expect(dv(bold).getUint16(62) & 33).toBe(33); // bold + italic
  });

  it('post is version 3 and 32 bytes', () => {
    const t = makePost(-100, 50);
    expect(t.length).toBe(32);
    expect(dv(t).getUint32(0)).toBe(0x00030000);
    expect(dv(t).getInt16(8)).toBe(-100);
  });
});

describe('glyphLoops', () => {
  it('collects contours from visible drawing layers, ignoring hidden ones and degenerate loops', () => {
    const a = newDrawingLayer('A');
    a.contours = [{ nodes: [node(0, 0), node(10, 0), node(10, 10)] }, { nodes: [node(0, 0)] }];
    const b = newDrawingLayer('B');
    b.visible = false;
    b.contours = [{ nodes: [node(0, 0), node(5, 0), node(5, 5)] }];
    const loops = glyphLoops({ layers: [a, b] });
    expect(loops).toHaveLength(1);
    expect(loops[0]).toHaveLength(3);
  });
});
