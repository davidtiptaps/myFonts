// Server-side PIN: only a salted scrypt hash is stored (data/pin.json), never the PIN.
// A server with no PIN yet adopts the first one it sees (the app sends it in X-MyFonts-Pin).
// 4-digit PINs are easy to guess, so failures are rate-limited per client address.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

interface PinFile {
  salt: string;
  hash: string;
}

export const PIN_PATTERN = /^\d{4}$/;

const hashPin = (salt: Buffer, pin: string): Buffer => scryptSync(pin, salt, 32);

export class PinStore {
  private rec: PinFile | null = null;

  constructor(private readonly file: string) {
    if (existsSync(file)) {
      try {
        this.rec = JSON.parse(readFileSync(file, 'utf8')) as PinFile;
      } catch {
        this.rec = null; // unreadable file: treated as "no PIN yet"
      }
    }
  }

  get isSet(): boolean {
    return this.rec !== null;
  }

  /** True when the PIN matches. With no PIN stored, a valid-looking PIN is adopted (first use). */
  verifyOrAdopt(pin: string): boolean {
    if (!PIN_PATTERN.test(pin)) return false;
    if (!this.rec) {
      this.set(pin);
      return true;
    }
    const expected = Buffer.from(this.rec.hash, 'hex');
    return timingSafeEqual(expected, hashPin(Buffer.from(this.rec.salt, 'hex'), pin));
  }

  /** Replace the stored PIN (caller has already verified the old one). */
  set(pin: string): void {
    const salt = randomBytes(16);
    this.rec = { salt: salt.toString('hex'), hash: hashPin(salt, pin).toString('hex') };
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.rec));
    renameSync(tmp, this.file);
  }
}

/** Blocks a client address for a while after repeated wrong PINs. */
export class Throttle {
  private readonly fails = new Map<string, { n: number; until: number }>();

  constructor(
    private readonly maxFails = 5,
    private readonly lockMs = 60_000,
  ) {}

  blockedFor(key: string, now = Date.now()): number {
    const f = this.fails.get(key);
    return f && f.until > now ? f.until - now : 0;
  }

  fail(key: string, now = Date.now()): void {
    const f = this.fails.get(key) ?? { n: 0, until: 0 };
    f.n += 1;
    if (f.n >= this.maxFails) {
      f.until = now + this.lockMs;
      f.n = 0;
    }
    this.fails.set(key, f);
  }

  ok(key: string): void {
    this.fails.delete(key);
  }
}
