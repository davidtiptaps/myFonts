// montage.mjs <dir> <out.png> <idx,idx,...> [crop x0,y0,x1,y1] : tile cell overlays side by side
import { PNG } from '../app/node_modules/pngjs/lib/png.js';
import fs from 'node:fs';
const [dir, out, list, crop] = process.argv.slice(2);
const [x0, y0, x1, y1] = (crop ?? '0,0,320,320').split(',').map(Number);
const ids = list.split(',');
const w = x1 - x0, h = y1 - y0;
const o = new PNG({ width: w * ids.length, height: h });
ids.forEach((id, k) => {
  const p = PNG.sync.read(fs.readFileSync(`${dir}/cell-${id}.png`));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) o.data[(y * o.width + k * w + x) * 4 + c] = p.data[((y + y0) * 320 + x + x0) * 4 + c];
});
fs.writeFileSync(out, PNG.sync.write(o));
