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

// ------------------------------------------------------------ whole library

export const LIBRARY_FORMAT = 'myfonts-library';

/** Every project in one file (Settings > Backup). Each entry is a normal project backup. */
export interface LibraryBackup {
  format: typeof LIBRARY_FORMAT;
  version: number;
  exportedAt: string;
  appVersion: string;
  projects: ProjectBackup[];
}

export function makeLibraryBackup(projects: ProjectBackup[], appVersion: string, now = new Date()): LibraryBackup {
  return { format: LIBRARY_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), appVersion, projects };
}

export function libraryBackupFileName(now = new Date()): string {
  return `myFonts Library Backup ${now.toISOString().slice(0, 10)}.json`;
}

/** Accept either a single-font backup or a whole-library backup; always returns a list of projects. */
export function parseAnyBackup(text: string): ProjectBackup[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const lib = data as Partial<LibraryBackup> | null;
  if (lib && lib.format === LIBRARY_FORMAT) {
    if (typeof lib.version !== 'number' || lib.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of myFonts.');
    if (!Array.isArray(lib.projects)) throw new Error('This backup is incomplete.');
    return lib.projects.map((p) => parseBackup(JSON.stringify(p)));
  }
  return [parseBackup(text)];
}

export type RestoreAction = 'add' | 'replace' | 'keep';

/**
 * Decide what a restore does with each project. Same rule as sync: the newer edit wins.
 * Unknown projects are added; a backup newer than the local copy replaces it; otherwise the local copy is kept.
 */
export function planRestore(local: readonly { id: string; updatedAt: number }[], incoming: readonly ProjectBackup[]): { backup: ProjectBackup; action: RestoreAction }[] {
  const byId = new Map(local.map((p) => [p.id, p.updatedAt]));
  return incoming.map((backup) => {
    const have = byId.get(backup.project.id);
    const action: RestoreAction = have === undefined ? 'add' : backup.project.updatedAt > have ? 'replace' : 'keep';
    return { backup, action };
  });
}

export function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
