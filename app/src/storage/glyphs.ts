// Glyph records in the `glyphs` store, keyed by [projectId, char].

import type { Glyph } from '../editor/types.ts';
import { normalizeGlyph } from '../layers/model.ts';
import { done, openDb, request } from './db.ts';

export async function listGlyphs(projectId: string): Promise<Glyph[]> {
  const db = await openDb();
  const all = await request(db.transaction('glyphs').objectStore('glyphs').index('byProject').getAll(projectId) as IDBRequest<Glyph[]>);
  return all.map(normalizeGlyph);
}

export async function getGlyph(projectId: string, char: string): Promise<Glyph | undefined> {
  const db = await openDb();
  const g = await request(db.transaction('glyphs').objectStore('glyphs').get([projectId, char]) as IDBRequest<Glyph | undefined>);
  return g && normalizeGlyph(g);
}

/** Save a glyph and update its project's glyph count and modified time in one transaction. */
export async function putGlyph(glyph: Glyph, countDrawn: (all: Glyph[]) => number): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['glyphs', 'projects'], 'readwrite');
  const glyphs = tx.objectStore('glyphs');
  glyphs.put(glyph);
  const all = ((await request(glyphs.index('byProject').getAll(glyph.projectId))) as Glyph[]).map(normalizeGlyph);
  const projects = tx.objectStore('projects');
  const project = (await request(projects.get(glyph.projectId))) as { glyphCount: number; updatedAt: number } | undefined;
  if (project) {
    project.glyphCount = countDrawn(all);
    project.updatedAt = glyph.updatedAt;
    projects.put(project);
  }
  await done(tx);
}
