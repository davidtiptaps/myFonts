// Thin promise wrapper over IndexedDB. One database, three stores:
//   projects  keyPath "id"                    project metadata (library list)
//   glyphs    keyPath ["projectId", "char"]   glyph outlines, index "byProject"
//   settings  keyPath "key"                   small key/value records
//   images    keyPath ["projectId", "id"]     reference image blobs, index "byProject" (v2)
// Bump DB_VERSION and extend upgrade() for schema changes; never drop user data.

const DB_NAME = 'myfonts';
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => upgrade(req.result, req.transaction);
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgraded the schema: close so it can proceed, reopen lazily.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('IndexedDB open failed'));
    };
  });
  return dbPromise;
}

function upgrade(db: IDBDatabase, _tx: IDBTransaction | null): void {
  if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
  if (!db.objectStoreNames.contains('glyphs')) {
    const glyphs = db.createObjectStore('glyphs', { keyPath: ['projectId', 'char'] });
    glyphs.createIndex('byProject', 'projectId');
  }
  if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
  if (!db.objectStoreNames.contains('images')) {
    const images = db.createObjectStore('images', { keyPath: ['projectId', 'id'] });
    images.createIndex('byProject', 'projectId');
  }
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** Resolves when the transaction commits (not merely when its requests succeed). */
export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Ask Safari to keep our storage. Home Screen web apps are usually granted
 * this; without it iOS may evict data after weeks of no use. Returns the state.
 */
export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}

export async function isPersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    return false;
  }
}
