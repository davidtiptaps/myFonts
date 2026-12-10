// Whole-library backup and restore (Settings > Backup).

import { getSetting, listGlyphs, listImages, listProjects, replaceProject, setSetting } from '../storage/index.ts';
import { base64ToBlob, blobToBase64, libraryBackupFileName, makeBackup, makeLibraryBackup, parseAnyBackup, planRestore, type ProjectBackup } from './backup.ts';
import { deliverFile, type DeliverResult } from './deliver.ts';

const K_LAST_BACKUP = 'backup.last';

export const getLastBackup = (): Promise<number | undefined> => getSetting<number>(K_LAST_BACKUP);

/** Build one file with every project, glyph, layer and reference image, and hand it to the share sheet. */
export async function exportLibraryBackup(): Promise<{ result: DeliverResult; count: number }> {
  const projects = await listProjects();
  const entries: ProjectBackup[] = [];
  for (const p of projects) {
    const [glyphs, images] = await Promise.all([listGlyphs(p.id), listImages(p.id)]);
    const encoded = await Promise.all(images.map(async (i) => ({ id: i.id, type: i.blob.type, data: await blobToBase64(i.blob) })));
    entries.push(makeBackup(p, glyphs, encoded, __APP_VERSION__));
  }
  const file = JSON.stringify(makeLibraryBackup(entries, __APP_VERSION__));
  const result = await deliverFile(file, libraryBackupFileName(), 'application/json');
  if (result !== 'cancelled') await setSetting(K_LAST_BACKUP, Date.now());
  return { result, count: entries.length };
}

export interface RestoreSummary {
  added: number;
  replaced: number;
  kept: number;
}

/** Restore from a single-font or whole-library backup. Newer edit wins per project; each project is written atomically. */
export async function restoreFromText(text: string): Promise<RestoreSummary> {
  const incoming = parseAnyBackup(text);
  const plan = planRestore(await listProjects(), incoming);
  const summary: RestoreSummary = { added: 0, replaced: 0, kept: 0 };
  for (const { backup, action } of plan) {
    if (action === 'keep') {
      summary.kept++;
      continue;
    }
    await replaceProject({
      project: backup.project,
      glyphs: backup.glyphs,
      images: backup.images.map((i) => ({ id: i.id, blob: base64ToBlob(i.data, i.type) })),
    });
    if (action === 'add') summary.added++;
    else summary.replaced++;
  }
  return summary;
}
