// Project backup: one JSON file holding the project, every glyph (editable vectors,
// layers) and the reference images (base64). Restoring arrives with deliverable 8.

import type { Glyph } from '../editor/types.ts';
import type { Project } from '../library/model.ts';

export const BACKUP_FORMAT = 'myfonts-backup';
export const BACKUP_VERSION = 1;

export interface BackupImage {
  id: string;
  /** MIME type of the original blob. */
  type: string;
  /** Base64 of the blob bytes. */
  data: string;
}

export interface ProjectBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion: string;
  project: Project;
  glyphs: Glyph[];
  images: BackupImage[];
}

export function makeBackup(project: Project, glyphs: Glyph[], images: BackupImage[], appVersion: string, now = new Date()): ProjectBackup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), appVersion, project, glyphs, images };
}

/** Parse and sanity-check a backup file; throws a readable Error when it is not one of ours. */
export function parseBackup(text: string): ProjectBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const b = data as Partial<ProjectBackup> | null;
  if (!b || b.format !== BACKUP_FORMAT) throw new Error('This is not a myFonts backup.');
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of myFonts.');
  if (!b.project || typeof b.project.id !== 'string' || !Array.isArray(b.glyphs) || !Array.isArray(b.images)) throw new Error('This backup is incomplete.');
  return b as ProjectBackup;
}

export function backupFileName(projectName: string, now = new Date()): string {
  const clean = projectName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Font';
  return `${clean} Backup ${now.toISOString().slice(0, 10)}.json`;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error ?? new Error('Could not read image'));
    r.readAsDataURL(blob);
  });
}
