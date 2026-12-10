// Project CRUD on top of db.ts. Glyph records are opaque here: any object with
// projectId + char. Deleting or duplicating a project carries its glyphs along.

import type { Project } from '../library/model.ts';
import { done, openDb, request } from './db.ts';

interface GlyphRecord {
  projectId: string;
  char: string;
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
  const tx = db.transaction(['projects', 'glyphs'], 'readwrite');
  tx.objectStore('projects').delete(id);
  const keys = await request(tx.objectStore('glyphs').index('byProject').getAllKeys(id));
  for (const key of keys) tx.objectStore('glyphs').delete(key);
  await done(tx);
}

/** Store `copy` (already given a new id and name) and copy the source project's glyphs to it. */
export async function duplicateProject(sourceId: string, copy: Project): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['projects', 'glyphs'], 'readwrite');
  tx.objectStore('projects').put(copy);
  const glyphs = tx.objectStore('glyphs');
  const records = (await request(glyphs.index('byProject').getAll(sourceId))) as GlyphRecord[];
  for (const g of records) glyphs.put({ ...g, projectId: copy.id });
  await done(tx);
}
