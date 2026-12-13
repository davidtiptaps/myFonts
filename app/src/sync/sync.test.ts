import { describe, expect, it } from 'vitest';
import { checkPin, isValidPin, makePinRecord } from './pin.ts';
import { planSync } from './plan.ts';
import { normalizeServerUrl } from './client.ts';

describe('pin', () => {
  it('accepts exactly four digits', () => {
    expect(isValidPin('0420')).toBe(true);
    for (const bad of ['123', '12345', 'abcd', '12 4', '']) expect(isValidPin(bad)).toBe(false);
  });
  it('stores a salted hash that verifies', async () => {
    const a = await makePinRecord('1234');
    const b = await makePinRecord('1234');
    expect(a.hash).not.toBe(b.hash);
    expect(a.hash).not.toContain('1234');
    expect(await checkPin(a, '1234')).toBe(true);
    expect(await checkPin(a, '1235')).toBe(false);
  });
});

describe('planSync', () => {
  it('newest edit wins per project', () => {
    const plan = planSync(
      [{ id: 'a', updatedAt: 5 }, { id: 'b', updatedAt: 1 }, { id: 'c', updatedAt: 3 }, { id: 'd', updatedAt: 9 }],
      [{ id: 'a', updatedAt: 2 }, { id: 'b', updatedAt: 4 }, { id: 'c', updatedAt: 3 }, { id: 'e', updatedAt: 1 }],
    );
    expect(plan).toEqual({ push: ['a', 'd'], pull: ['b', 'e'], same: ['c'], remove: [] });
  });
  it('a deleted font is removed from the server, never pulled back', () => {
    const plan = planSync([{ id: 'a', updatedAt: 1 }], [{ id: 'a', updatedAt: 1 }, { id: 'x', updatedAt: 9 }, { id: 'y', updatedAt: 2 }], new Set(['x', 'gone']));
    expect(plan).toEqual({ push: [], pull: ['y'], same: ['a'], remove: ['x'] });
  });
});

describe('server url', () => {
  it('normalises and requires https', () => {
    expect(normalizeServerUrl(' laptop.ts.net:8443/ ')).toBe('https://laptop.ts.net:8443');
    expect(() => normalizeServerUrl('http://x')).toThrow(/https/);
    expect(() => normalizeServerUrl('')).toThrow();
  });
});

describe('update check', () => {
  it('compares versions numerically', async () => {
    const { compareVersions, isNewer } = await import('./update.ts');
    expect(compareVersions('0.9.0', '0.8.0')).toBeGreaterThan(0);
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    // minor 9 -> 10 must not compare as strings
    expect(compareVersions('1.10.2', '1.9.7')).toBeGreaterThan(0);
    expect(compareVersions('1.9.7', '1.10.0')).toBeLessThan(0);
    expect(isNewer('1.10.0', '1.9.9')).toBe(true);
    expect(isNewer('1.9.9', '1.10.0')).toBe(false);
    expect(isNewer('0.8.0', '0.8.0')).toBe(false);
    expect(isNewer('0.9.0', '0.8.0')).toBe(true);
  });
});

import { defaultDeviceName, makeDeviceId } from './device.ts';

describe('device identity', () => {
  it('makes unique ids the server accepts', () => {
    const a = makeDeviceId();
    expect(a).toMatch(/^[A-Za-z0-9-]{16,64}$/);
    expect(makeDeviceId()).not.toBe(a);
  });
  it('guesses a label from the user agent', () => {
    expect(defaultDeviceName('Mozilla/5.0 (iPad; CPU OS 17_0)', 5)).toBe('iPad');
    expect(defaultDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 5)).toBe('iPad');
    expect(defaultDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 0)).toBe('Mac');
    expect(defaultDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 5)).toBe('iPhone');
  });
});
