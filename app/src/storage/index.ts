// Module: storage. IndexedDB persistence for projects, glyphs and settings.
export { openDb, requestPersistence, isPersisted } from './db.ts';
export { listProjects, getProject, putProject, deleteProject, duplicateProject } from './projects.ts';
export { listGlyphs, getGlyph, putGlyph } from './glyphs.ts';
export { putImage, getImage, listImages } from './images.ts';
export { getSetting, setSetting, deleteSetting, isQuotaError, storageEstimate } from './settings.ts';
export { replaceProject, type RestorableProject } from './restore.ts';
