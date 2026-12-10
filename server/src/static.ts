// Static hosting of builds/latest. pdf.js ships a .mjs worker that must be served as JavaScript.

import { createReadStream, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Files that must never be cached so updates are noticed (service worker, shell, version). */
const NO_CACHE = new Set(['sw.js', 'index.html', 'registerSW.js', 'manifest.json', 'version.json']);

/** Maps a URL path to a file under root, or undefined when it would escape root. */
export function resolveStatic(root: string, urlPath: string): string | undefined {
  let p: string;
  try {
    p = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  } catch {
    return undefined;
  }
  if (p.includes('\0')) return undefined;
  if (p.endsWith('/')) p += 'index.html';
  const full = normalize(join(root, p));
  return full === root || full.startsWith(root + sep) ? full : undefined;
}

export function serveStatic(root: string, urlPath: string, res: ServerResponse, headOnly: boolean): boolean {
  const file = resolveStatic(root, urlPath);
  if (!file) return false;
  let st;
  try {
    st = statSync(file);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;
  const name = file.slice(file.lastIndexOf(sep) + 1);
  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': NO_CACHE.has(name) ? 'no-cache' : 'public, max-age=3600',
  });
  if (headOnly) res.end();
  else createReadStream(file).pipe(res);
  return true;
}
