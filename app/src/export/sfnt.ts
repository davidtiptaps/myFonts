// SFNT container: assemble a font file from raw tables, or split one into tables.
//
// File layout: 12-byte header (version, table count, binary-search hints), then a
// 16-byte record per table (tag, checksum, offset, length) sorted by tag, then the
// table data, each padded to a 4-byte boundary. head.checkSumAdjustment makes the
// whole-file checksum equal 0xB1B0AFBA.

export type Tables = Map<string, Uint8Array>;

/** Sum of big-endian uint32 words (zero padded), mod 2^32. */
export function checksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const w = ((data[i] ?? 0) << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum;
}

/** Build a font file. `flavor` is 0x00010000 (TrueType) or 'OTTO' (CFF). `head` must be present. */
export function assemble(tables: Tables, flavor: 'ttf' | 'otf'): Uint8Array {
  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const entrySelector = Math.floor(Math.log2(n));
  const searchRange = 16 * 2 ** entrySelector;
  let offset = 12 + 16 * n;
  const placed = tags.map((tag) => {
    const data = tables.get(tag) as Uint8Array;
    const rec = { tag, data, offset };
    offset += (data.length + 3) & ~3;
    return rec;
  });
  const out = new Uint8Array(offset);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, flavor === 'ttf' ? 0x00010000 : 0x4f54544f);
  dv.setUint16(4, n);
  dv.setUint16(6, searchRange);
  dv.setUint16(8, entrySelector);
  dv.setUint16(10, n * 16 - searchRange);
  let headAt = -1;
  placed.forEach((p, i) => {
    const r = 12 + 16 * i;
    for (let k = 0; k < 4; k++) out[r + k] = p.tag.charCodeAt(k);
    dv.setUint32(r + 4, checksum(p.data));
    dv.setUint32(r + 8, p.offset);
    dv.setUint32(r + 12, p.data.length);
    out.set(p.data, p.offset);
    if (p.tag === 'head') headAt = p.offset;
  });
  if (headAt >= 0) {
    // The head checksum in the directory was computed with checkSumAdjustment = 0 (callers leave it 0).
    dv.setUint32(headAt + 8, 0);
    dv.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  }
  return out;
}

/** Split a font file into its tables (copies, so they can be modified). */
export function readTables(buf: ArrayBuffer | Uint8Array): Tables {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint16(4);
  const tables: Tables = new Map();
  for (let i = 0; i < n; i++) {
    const r = 12 + 16 * i;
    const tag = String.fromCharCode(u8[r] ?? 0, u8[r + 1] ?? 0, u8[r + 2] ?? 0, u8[r + 3] ?? 0);
    const off = dv.getUint32(r + 8);
    const len = dv.getUint32(r + 12);
    tables.set(tag, u8.slice(off, off + len));
  }
  return tables;
}

/** Tiny growable big-endian writer. */
export class Writer {
  private bytes: number[] = [];
  u8(v: number): this { this.bytes.push(v & 0xff); return this; }
  u16(v: number): this { this.bytes.push((v >> 8) & 0xff, v & 0xff); return this; }
  i16(v: number): this { return this.u16(v & 0xffff); }
  u32(v: number): this { this.bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff); return this; }
  i32(v: number): this { return this.u32(v >>> 0); }
  /** 64-bit LONGDATETIME from seconds. */
  i64(v: number): this { return this.u32(Math.floor(v / 2 ** 32)).u32(v >>> 0); }
  tag(s: string): this { for (let i = 0; i < 4; i++) this.u8(s.charCodeAt(i) || 32); return this; }
  raw(b: ArrayLike<number>): this { for (let i = 0; i < b.length; i++) this.bytes.push((b[i] as number) & 0xff); return this; }
  get length(): number { return this.bytes.length; }
  done(): Uint8Array { return Uint8Array.from(this.bytes); }
}
