// myFonts laptop server: HTTPS (Tailscale cert) on 8443, hosts builds/latest, PIN-protected sync.
//   GET  /api/version         -> { version, notes }            (public)
//   GET  /api/projects        -> [{ id, updatedAt }]           (PIN)
//   GET  /api/projects/:id    -> ProjectBackup JSON            (PIN)
//   PUT  /api/projects/:id    <- ProjectBackup JSON            (PIN; the older copy is kept in data/older)
//   POST /api/pin             <- { pin }  change the PIN       (PIN header = old one)
// Everything else is static files from builds/latest.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIN_PATTERN, PinStore, Throttle } from './pin.js';
import { serveStatic } from './static.js';
import { ID_PATTERN, ProjectStore, stampOf } from './store.js';

export const DEFAULT_PORT = 8443;
const MAX_BODY = 256 * 1024 * 1024; // backups embed reference images as base64
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');
const certDir = join(root, 'certs');
const buildDir = join(root, 'builds', 'latest');
const port = Number(process.env['MYFONTS_PORT'] ?? DEFAULT_PORT);

const pin = new PinStore(join(dataDir, 'pin.json'));
const throttle = new Throttle();
const store = new ProjectStore(dataDir);

// ---- status: devices and last sync, persisted so the launcher can show them after a restart ----
interface Device {
  address: string;
  agent: string;
  lastSeen: number;
}
interface Status {
  lastSync: number | null;
  devices: Device[];
}
const statusFile = join(dataDir, 'status.json');
let status: Status = { lastSync: null, devices: [] };
try {
  if (existsSync(statusFile)) status = JSON.parse(readFileSync(statusFile, 'utf8')) as Status;
} catch {
  /* start fresh */
}
const saveStatus = (): void => {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(statusFile, JSON.stringify(status, null, 2));
};

const stamp = (t: number): string => new Date(t).toLocaleString();
const log = (msg: string): void => console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);

function noteDevice(req: IncomingMessage, synced: boolean): void {
  const address = (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
  const agent = String(req.headers['user-agent'] ?? '').replace(/\(.*?\)/, '').trim().slice(0, 60) || 'unknown';
  const now = Date.now();
  const d = status.devices.find((x) => x.address === address);
  if (d) {
    d.lastSeen = now;
    d.agent = agent;
  } else status.devices.push({ address, agent, lastSeen: now });
  if (synced) status.lastSync = now;
  saveStatus();
}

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

const clientKey = (req: IncomingMessage): string => req.socket.remoteAddress ?? 'unknown';

/** Checks X-MyFonts-Pin; replies 401/429 and returns false when it fails. */
function authorize(req: IncomingMessage, res: ServerResponse): boolean {
  const key = clientKey(req);
  const wait = throttle.blockedFor(key);
  if (wait) {
    res.setHeader('Retry-After', Math.ceil(wait / 1000));
    send(res, 429, { error: 'Too many wrong PINs. Try again in a minute.' });
    return false;
  }
  const given = String(req.headers['x-myfonts-pin'] ?? '');
  const hadPin = pin.isSet;
  if (!pin.verifyOrAdopt(given)) {
    throttle.fail(key);
    log(`Rejected a request from ${key}: wrong PIN.`);
    send(res, 401, { error: 'Wrong PIN.' });
    return false;
  }
  if (!hadPin) log('No PIN was set, so the first PIN received has been adopted.');
  throttle.ok(key);
  return true;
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
  if (!authorize(req, res)) return;

  if (path === '/api/projects' && method === 'GET') {
    noteDevice(req, false);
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
    pin.set(newPin);
    log('PIN changed.');
    return send(res, 200, { ok: true });
  }
  const m = /^\/api\/projects\/([^/]+)$/.exec(path);
  if (m) {
    const id = decodeURIComponent(m[1] ?? '');
    if (!ID_PATTERN.test(id)) return send(res, 400, { error: 'Bad project id.' });
    if (method === 'GET') {
      const text = store.get(id);
      noteDevice(req, false);
      return text === undefined ? send(res, 404, { error: 'Not found.' }) : send(res, 200, text);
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
      const r = store.put(id, text, s.updatedAt);
      noteDevice(req, true);
      log(`Synced font ${id} (${r.current === 'incoming' ? 'stored' : 'server copy was newer'}${r.archived ? ', older copy kept' : ''}).`);
      return send(res, 200, r);
    }
  }
  send(res, 404, { error: 'Not found.' });
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = req.url ?? '/';
  const path = url.split('?')[0] ?? '/';
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-MyFonts-Pin, Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS' });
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
  console.log(`  PIN:       ${pin.isSet ? 'set' : 'not set yet (the first PIN the iPad sends will be adopted)'}`);
  console.log(`  Last sync: ${status.lastSync ? stamp(status.lastSync) : 'never'}`);
  const online = ts.peers.filter((p) => p.Online).map((p) => p.HostName).filter(Boolean);
  console.log(`  Tailscale: ${ts.name ? `on (${ts.name})` : 'not detected'}${online.length ? `; online devices: ${online.join(', ')}` : ''}`);
  const seen = [...status.devices].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 5);
  console.log(`  Devices that have connected: ${seen.length ? '' : 'none yet'}`);
  for (const d of seen) console.log(`    ${d.address}  ${d.agent}  last seen ${stamp(d.lastSeen)}`);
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
    saveStatus();
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(s, () => stop(s));
}

void main();
