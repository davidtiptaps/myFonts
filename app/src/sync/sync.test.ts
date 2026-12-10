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
    expect(plan).toEqual({ push: ['a', 'd'], pull: ['b', 'e'], same: ['c'] });
  });
});

describe('server url', () => {
  it('normalises and requires https', () => {
    expect(normalizeServerUrl(' laptop.ts.net:8443/ ')).toBe('https://laptop.ts.net:8443');
    expect(() => normalizeServerUrl('http://x')).toThrow(/https/);
    expect(() => normalizeServerUrl('')).toThrow();
  });
});
