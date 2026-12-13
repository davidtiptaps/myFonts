// myFonts laptop server: HTTPS (Tailscale cert) on 8445, hosts builds/latest, PIN-protected sync.
//   GET  /api/version         -> { version, notes }            (public)
// Every other /api call needs X-MyFonts-Device (a random ID the app generates once per install) and
// X-MyFonts-Pin; each device has its own PIN and its own backups (see devices.ts). X-MyFonts-Device-Name
// (percent-encoded) is the editable label shown in the server window.
//   GET  /api/projects        -> [{ id, updatedAt }]           (this device's fonts only)
//   GET  /api/projects/:id    -> ProjectBackup JSON
//   PUT  /api/projects/:id    <- ProjectBackup JSON            (the older copy is kept in the device's older/ folder)
//   POST /api/pin             <- { pin }  change this device's PIN (PIN header = its old one)
// Everything else is static files from builds/latest.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Device, DEVICE_ID_PATTERN, DeviceRegistry, cleanName } from './devices.js';
import { PIN_PATTERN, Throttle } from './pin.js';
import { serveStatic } from './static.js';
import { ID_PATTERN, stampOf } from './store.js';

export const DEFAULT_PORT = 8445;
const MAX_BODY = 256 * 1024 * 1024; // backups embed reference images as base64
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');
const certDir = join(root, 'certs');
const buildDir = join(root, 'builds', 'latest');
const port = Number(process.env['MYFONTS_PORT'] ?? DEFAULT_PORT);

const throttle = new Throttle();
const registry = new DeviceRegistry(dataDir);

const stamp = (t: number): string => new Date(t).toLocaleString();
const pin4 = (d: { meta: { pinShown?: string } }): string => d.meta.pinShown ?? '(unknown until it next syncs)';
const log = (msg: string): void => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);

// ---- request helpers ----
function send(res: ServerResponse, code: number, body: unknown, type = 'application/json'): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}

/** Ordinary uploads take a backup snapshot at most this often (twice a day). */
const SNAPSHOT_GAP_MS = 12 * 3600_000;

const clientKey = (req: IncomingMessage): string => req.socket.remoteAddress ?? 'unknown';

/**
 * Identifies the device (X-MyFonts-Device) and checks its PIN (X-MyFonts-Pin); replies 400/401/429 and
 * returns undefined when that fails. A device the server has never seen is registered with its first PIN.
 */
function authorize(req: IncomingMessage, res: ServerResponse): { device: Device; name: string | undefined } | undefined {
  const addr = clientKey(req);
  const id = String(req.headers['x-myfonts-device'] ?? '');
  if (!DEVICE_ID_PATTERN.test(id)) {
    send(res, 426, { error: 'This app version is too old for the server. Open Settings > About > Check for Updates.' });
    return undefined;
  }
  // Throttle by address and by device, so neither guessing from one iPad nor from one address gets far.
  const keys = [`addr:${addr}`, `dev:${id}`];
  const wait = Math.max(...keys.map((k) => throttle.blockedFor(k)));
  if (wait) {
    res.setHeader('Retry-After', Math.ceil(wait / 1000));
    send(res, 429, { error: 'Too many wrong PINs. Try again in a minute.' });
    return undefined;
  }
  const name = cleanName(req.headers['x-myfonts-device-name']);
  const r = registry.resolve(id, String(req.headers['x-myfonts-pin'] ?? ''), name);
  if (!r.ok) {
    if (r.reason === 'too-many') return void send(res, 403, { error: 'This server has too many registered devices.' });
    keys.forEach((k) => throttle.fail(k));
    log(`Rejected a request from ${addr} (device ${id.slice(0, 8)}): wrong PIN.`);
    send(res, 401, { error: 'Wrong PIN.' });
    return undefined;
  }
  keys.forEach((k) => throttle.ok(k));
  if (r.created) log(`New device registered: "${r.device.meta.name}" (${id.slice(0, 8)}) PIN ${pin4(r.device)}${r.migrated ? ' — took over the existing fonts and PIN.' : '.'}`);
  return { device: r.device, name };
}

function readVersion(): { version: string; notes: string } {
  try {
    return JSON.parse(readFileSync(join(buildDir, 'version.json'), 'utf8')) as { version: string; notes: string };
  } catch {
    return { version: '0.0.0', notes: 'No build deployed.' };
  }
}

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? 'GET';
  if (path === '/api/version' && method === 'GET') return send(res, 200, readVersion());
  const auth = authorize(req, res);
  if (!auth) return;
  const { device, name } = auth;
  const store = device.store;

  if (path === '/api/projects' && method === 'GET') {
    device.touch(name, false);
    return send(res, 200, store.list());
  }
  if (path === '/api/pin' && method === 'POST') {
    let newPin: unknown;
    try {
      newPin = (JSON.parse(await readBody(req)) as { pin?: unknown }).pin;
    } catch {
      return send(res, 400, { error: 'Bad request.' });
    }
    if (typeof newPin !== 'string' || !PIN_PATTERN.test(newPin)) return send(res, 400, { error: 'A PIN is exactly 4 digits.' });
    device.pin.set(newPin);
    device.meta.pinShown = newPin;
    device.save();
    device.touch(name, false);
    log(`PIN changed for "${device.meta.name}": now ${newPin}.`);
    return send(res, 200, { ok: true });
  }
  if (path === '/api/snapshots' && method === 'GET') {
    device.touch(name, false);
    return send(res, 200, store.listSnapshots());
  }
  const sm = /^\/api\/snapshots\/(\d+)\/restore$/.exec(path);
  if (sm && method === 'POST') {
    store.snapshotIfDue(0); // keep what is there now too, in case the restore is a mistake
    const ids = store.restoreSnapshot(sm[1] ?? '');
    device.touch(name, false);
    if (!ids) return send(res, 404, { error: 'No such backup.' });
    log(`"${device.meta.name}" restored backup ${sm[1]}: ${ids.length} font(s) brought back.`);
    return send(res, 200, { restored: ids });
  }
  const m = /^\/api\/projects\/([^/]+)$/.exec(path);
  if (m) {
    const id = decodeURIComponent(m[1] ?? '');
    if (!ID_PATTERN.test(id)) return send(res, 400, { error: 'Bad project id.' });
    if (method === 'GET') {
      const text = store.get(id);
      device.touch(name, false);
      return text === undefined ? send(res, 404, { error: 'Not found.' }) : send(res, 200, text);
    }
    if (method === 'DELETE') {
      // The device deleted this font: take a snapshot first (so it can be restored), then drop it.
      store.snapshotIfDue(10 * 60_000, Date.now(), id);
      const gone = store.remove(id);
      device.touch(name, true);
      log(`"${device.meta.name}" deleted font ${id}${gone ? ' (still in the latest backup snapshot)' : ' (was not on the server)'}.`);
      return send(res, 200, { ok: true });
    }
    if (method === 'PUT') {
      let text: string;
      try {
        text = await readBody(req);
      } catch {
        return send(res, 413, { error: 'Too large.' });
      }
      const s = stampOf(text);
      if (!s || s.id !== id) return send(res, 400, { error: 'This is not a backup of that font.' });
      store.snapshotIfDue(SNAPSHOT_GAP_MS);
      const r = store.put(id, text, s.updatedAt);
      device.touch(name, true);
      log(`"${device.meta.name}" synced font ${id} (${r.current === 'incoming' ? 'stored' : 'server copy was newer'}${r.archived ? ', older copy kept' : ''}).`);
      return send(res, 200, r);
    }
  }
  send(res, 404, { error: 'Not found.' });
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';
  const path = url.split('?')[0] ?? '/';
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-MyFonts-Pin, Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS' });
    return void res.end();
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (path.startsWith('/api/')) {
    handleApi(req, res, path).catch((e: unknown) => {
      log(`Error: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) send(res, 500, { error: 'Server error.' });
    });
    return;
  }
  const head = req.method === 'HEAD';
  if (req.method !== 'GET' && !head) return send(res, 405, { error: 'Method not allowed.' });
  if (!serveStatic(buildDir, path, res, head)) send(res, 404, 'Not found', 'text/plain');
}

// ---- Tailscale info (address, devices) via the CLI; all optional ----
function tailscale(args: string[]): Promise<string | undefined> {
  return new Promise((ok) => execFile('tailscale', args, { timeout: 8000, windowsHide: true }, (err, out) => ok(err ? undefined : out)));
}

interface TsPeer {
  HostName?: string;
  Online?: boolean;
}
async function tailscaleInfo(): Promise<{ name?: string; peers: TsPeer[] }> {
  const out = await tailscale(['status', '--json']);
  if (!out) return { peers: [] };
  try {
    const j = JSON.parse(out) as { Self?: { DNSName?: string }; Peer?: Record<string, TsPeer> };
    const name = j.Self?.DNSName?.replace(/\.$/, '');
    return { ...(name ? { name } : {}), peers: Object.values(j.Peer ?? {}) };
  } catch {
    return { peers: [] };
  }
}

function loadCert(): { cert: Buffer; key: Buffer; name: string } | undefined {
  if (!existsSync(certDir)) return undefined;
  const crt = readdirSync(certDir).find((f) => f.endsWith('.crt'));
  if (!crt) return undefined;
  const base = crt.slice(0, -4);
  const keyFile = join(certDir, `${base}.key`);
  if (!existsSync(keyFile)) return undefined;
  return { cert: readFileSync(join(certDir, crt)), key: readFileSync(keyFile), name: base };
}

async function printStatus(scheme: string, host: string): Promise<void> {
  const ts = await tailscaleInfo();
  const v = readVersion();
  console.log('');
  console.log('  myFonts server is running');
  console.log(`  Address:   ${scheme}://${host}${port === 443 ? '' : `:${port}`}/   (enter this in Settings > Sync on the iPad)`);
  console.log(`  App build: v${v.version}`);
  const devices = registry.list();
  const lastSync = Math.max(0, ...devices.map((d) => d.meta.lastSync ?? 0));
  console.log(`  Last sync: ${lastSync ? stamp(lastSync) : 'never'}`);
  const online = ts.peers.filter((p) => p.Online).map((p) => p.HostName).filter(Boolean);
  console.log(`  Tailscale: ${ts.name ? `on (${ts.name})` : 'not detected'}${online.length ? `; online devices: ${online.join(', ')}` : ''}`);
  console.log(`  Registered devices (each has its own PIN and fonts): ${devices.length ? '' : 'none yet'}`);
  for (const d of devices.slice(0, 10)) console.log(`    ${d.meta.name}  [${d.id.slice(0, 8)}]  PIN ${pin4(d)}  ${d.store.list().length} fonts  last sync ${d.meta.lastSync ? stamp(d.meta.lastSync) : 'never'}`);
  if (registry.hasUnclaimedStore) console.log('  Existing fonts from before per-device sync are waiting: the first device to sync with its old PIN takes them over.');
  console.log('');
  console.log('  Press Ctrl+C or close this window to stop.');
  console.log('');
}

async function main(): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const cert = loadCert();
  const plain = process.env['MYFONTS_HTTP'] === '1';
  if (!cert && !plain) {
    console.error('No certificate found in server/certs/. Run start-server.bat (it creates one with Tailscale) or:');
    console.error('  tailscale cert --cert-file certs/<name>.crt --key-file certs/<name>.key <name>.ts.net');
    process.exit(1);
  }
  const server: Server = cert ? createHttps({ cert: cert.cert, key: cert.key }, handle) : createHttp(handle);
  server.requestTimeout = 5 * 60_000;
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, ok);
  }).catch((e: NodeJS.ErrnoException) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is another myFonts server window open?` : `Could not start: ${e.message}`);
    process.exit(1);
  });
  await printStatus(cert ? 'https' : 'http', cert?.name ?? 'localhost');

  // Clean shutdown on Ctrl+C, Ctrl+Break, window close (SIGHUP) and SIGTERM.
  let stopping = false;
  const stop = (sig: string): void => {
    if (stopping) return;
    stopping = true;
    log(`${sig} received, shutting down...`);
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => stop(s));
}

void main();
