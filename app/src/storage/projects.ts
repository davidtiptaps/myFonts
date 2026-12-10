// Project CRUD on top of db.ts. Glyph and image records are opaque here (any
// object with projectId). Deleting or duplicating a project carries them along.

import type { Project } from '../library/model.ts';
import { done, openDb, request } from './db.ts';

interface ProjectRecord {
  projectId: string;
  [key: string]: unknown;
}

export async function listProjects(): Promise<Project[]> {
  const db = await openDb();
  return request(db.transaction('projects').objectStore('projects').getAll() as IDBRequest<Project[]>);
}

export async function getProject(id: string): Promise<Project | undefined> {
  const db = await openDb();
  return request(db.transaction('projects').objectStore('projects').get(id) as IDBRequest<Project | undefined>);
}

export async function putProject(project: Project): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('projects', 'readwrite');
  tx.objectStore('projects').put(project);
  await done(tx);
}

/** Delete a project and all of its glyphs in one transaction. */
export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['projects', 'glyphs', 'images'], 'readwrite');
  tx.objectStore('projects').delete(id);
  for (const store of ['glyphs', 'images'] as const) {
    const keys = await request(tx.objectStore(store).index('byProject').getAllKeys(id));
    for (const key of keys) tx.objectStore(store).delete(key);
  }
  await done(tx);
}

/** Store `copy` (already given a new id and name) and copy the source project's glyphs to it. */
export async function duplicateProject(sourceId: string, copy: Project): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['projects', 'glyphs', 'images'], 'readwrite');
  tx.objectStore('projects').put(copy);
  // Images keep their ids, so the copied glyphs' reference layers still resolve.
  for (const store of ['glyphs', 'images'] as const) {
    const os = tx.objectStore(store);
    const records = (await request(os.index('byProject').getAll(sourceId))) as ProjectRecord[];
    for (const r of records) os.put({ ...r, projectId: copy.id });
  }
  await done(tx);
}
