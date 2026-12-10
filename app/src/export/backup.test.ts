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
