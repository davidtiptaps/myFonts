// Write a whole project (metadata, glyphs, images) in ONE transaction, replacing
// any existing copy. All-or-nothing: if it fails, the old copy is untouched.

import type { Glyph } from '../editor/types.ts';
import type { Project } from '../library/model.ts';
import { done, openDb, request } from './db.ts';

export interface RestorableProject {
  project: Project;
  glyphs: Glyph[];
  images: { id: string; blob: Blob }[];
}

export async function replaceProject(data: RestorableProject): Promise<void> {
  const db = await openDb();
  const id = data.project.id;
  const tx = db.transaction(['projects', 'glyphs', 'images'], 'readwrite');
  tx.objectStore('projects').put(data.project);
  for (const store of ['glyphs', 'images'] as const) {
    const keys = await request(tx.objectStore(store).index('byProject').getAllKeys(id));
    for (const key of keys) tx.objectStore(store).delete(key);
  }
  for (const g of data.glyphs) tx.objectStore('glyphs').put({ ...g, projectId: id });
  for (const i of data.images) tx.objectStore('images').put({ projectId: id, id: i.id, blob: i.blob });
  await done(tx);
}
