import { describe, expect, it } from 'vitest';
import { createProject } from '../library/model.ts';
import { backupFileName, makeBackup, parseBackup } from './backup.ts';

describe('backup', () => {
  const p = createProject({ name: 'My Font' }, 'p', 1, []);
  it('round-trips through JSON', () => {
    const b = makeBackup(p, [], [{ id: 'i', type: 'image/png', data: 'AAAA' }], '0.7.0', new Date('2026-01-02T03:04:05Z'));
    const back = parseBackup(JSON.stringify(b));
    expect(back.project.name).toBe('My Font');
    expect(back.images[0]?.data).toBe('AAAA');
    expect(backupFileName('A/B', new Date('2026-01-02T00:00:00Z'))).toBe('A B Backup 2026-01-02.json');
  });
  it('rejects other files', () => {
    expect(() => parseBackup('nope')).toThrow(/JSON/);
    expect(() => parseBackup('{"format":"x"}')).toThrow(/not a myFonts/);
    expect(() => parseBackup(JSON.stringify({ format: 'myfonts-backup', version: 99 }))).toThrow(/newer/);
  });
});

import { LIBRARY_FORMAT, base64ToBlob, makeLibraryBackup, parseAnyBackup, planRestore } from './backup.ts';

describe('library backup', () => {
  const mk = (id: string, updatedAt: number) => makeBackup({ ...createProject({ name: id }, id, 1, []), updatedAt }, [], [], '0.8.0');
  it('round-trips many projects and still reads single backups', () => {
    const lib = makeLibraryBackup([mk('a', 1), mk('b', 2)], '0.8.0');
    expect(lib.format).toBe(LIBRARY_FORMAT);
    expect(parseAnyBackup(JSON.stringify(lib)).map((b) => b.project.id)).toEqual(['a', 'b']);
    expect(parseAnyBackup(JSON.stringify(mk('c', 3)))).toHaveLength(1);
    expect(() => parseAnyBackup(JSON.stringify({ format: LIBRARY_FORMAT, version: 1 }))).toThrow(/incomplete/);
  });
  it('plans restore: newer wins', () => {
    const plan = planRestore([{ id: 'a', updatedAt: 5 }, { id: 'b', updatedAt: 5 }], [mk('a', 9), mk('b', 5), mk('c', 1)]);
    expect(plan.map((p) => p.action)).toEqual(['replace', 'keep', 'add']);
  });
  it('decodes base64', async () => {
    expect(await base64ToBlob('aGk=', 'text/plain').text()).toBe('hi');
  });
});
