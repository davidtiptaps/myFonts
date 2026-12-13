import { PNG } from '../app/node_modules/pngjs/lib/png.js';
import fs from 'node:fs';
// crop.mjs out.png x0,y0,w,h file1 file2 ... (side by side)
const [out, box, ...files] = process.argv.slice(2);
const [x0, y0, w, h] = box.split(',').map(Number);
const o = new PNG({ width: w * files.length + 10 * (files.length - 1), height: h }); o.data.fill(200);
files.forEach((f, k) => { const p = PNG.sync.read(fs.readFileSync(f)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) o.data[(y * o.width + k * (w + 10) + x) * 4 + c] = p.data[((y + y0) * p.width + x + x0) * 4 + c]; });
fs.writeFileSync(out, PNG.sync.write(o));
