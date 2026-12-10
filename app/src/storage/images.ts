// Reference image blobs in the `images` store, keyed by [projectId, id].
// Blobs are kept until the project is deleted, so undoing a layer deletion
// (or a duplicated layer) can always find its image.

import { done, openDb, request } from './db.ts';

interface ImageRecord {
  projectId: string;
  id: string;
  blob: Blob;
}

export async function putImage(projectId: string, id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('images', 'readwrite');
  tx.objectStore('images').put({ projectId, id, blob } satisfies ImageRecord);
  await done(tx);
}

export async function getImage(projectId: string, id: string): Promise<Blob | undefined> {
  const db = await openDb();
  const r = (await request(db.transaction('images').objectStore('images').get([projectId, id]))) as ImageRecord | undefined;
  return r?.blob;
}

/** Every reference image of a project (for backups). */
export async function listImages(projectId: string): Promise<{ id: string; blob: Blob }[]> {
  const db = await openDb();
  const all = (await request(db.transaction('images').objectStore('images').index('byProject').getAll(projectId))) as ImageRecord[];
  return all.map((r) => ({ id: r.id, blob: r.blob }));
}
