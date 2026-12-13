// Guard: the version the app reports (package.json) must equal what the server advertises (version.json),
// otherwise the update banner either never shows or shows forever.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (rel: string): { version: string } => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as { version: string };

describe('release versions', () => {
  it('app/package.json matches server/builds/latest/version.json', () => {
    expect(read('../../../server/builds/latest/version.json').version).toBe(read('../../package.json').version);
  });
});
