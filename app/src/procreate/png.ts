// Minimal streaming PNG writer (8-bit RGB, no alpha, filter 0).
//
// Why: the 2x Procreate template is 8320 x 4480 px. iPad Safari cannot make a single canvas that big
// (its canvas area limit is about 16.7 million pixels), so the sheet is drawn one row of cells at a time
// on a small canvas and the rows are fed here. zlib compression comes from the browser's
// CompressionStream, so memory stays at one row of pixels plus the (small) compressed result.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = (CRC_TABLE[(c ^ (p[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32([out.subarray(4, 8 + data.length)]));
  return out;
}

/** Is a streaming zlib compressor available (Safari 16.4+, all current browsers and Node)? */
export function canStreamPng(): boolean {
  return typeof CompressionStream !== 'undefined';
}

/**
 * Encode a PNG from RGBA rows supplied band by band. `nextBand(i)` returns the RGBA pixels of band i
 * (width x bandHeights[i]); alpha is dropped (the template is opaque).
 */
export async function encodePng(width: number, bandHeights: number[], nextBand: (i: number) => Uint8ClampedArray | Uint8Array | Promise<Uint8ClampedArray | Uint8Array>): Promise<Blob> {
  const height = bandHeights.reduce((a, b) => a + b, 0);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const cs = new CompressionStream('deflate'); // zlib wrapper, as PNG requires
  const compressed: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  const drain = (async () => {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      compressed.push(r.value as Uint8Array);
    }
  })();
  const writer = cs.writable.getWriter();
  for (let b = 0; b < bandHeights.length; b++) {
    const h = bandHeights[b] as number;
    const rgba = await nextBand(b);
    const raw = new Uint8Array(h * (1 + width * 3));
    let o = 0;
    for (let y = 0; y < h; y++) {
      raw[o++] = 0; // filter type: none
      let i = y * width * 4;
      for (let x = 0; x < width; x++, i += 4) {
        raw[o++] = rgba[i] as number;
        raw[o++] = rgba[i + 1] as number;
        raw[o++] = rgba[i + 2] as number;
      }
    }
    await writer.write(raw);
  }
  await writer.close();
  await drain;
  let total = 0;
  for (const c of compressed) total += c.length;
  const idat = new Uint8Array(total);
  let p = 0;
  for (const c of compressed) {
    idat.set(c, p);
    p += c.length;
  }
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))] as BlobPart[], { type: 'image/png' });
}
