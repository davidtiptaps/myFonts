// Fonts deleted on this device. Sync reads this list so a delete sticks: the server copy is removed
// instead of being pulled back. Stored in the `settings` store as { id: deletedAt }; an entry is dropped
// once the server confirmed the delete (or when the font is restored).

import { getSetting, setSetting } from '../storage/index.ts';

const K_DELETED = 'sync.deleted';

export type Deleted = Record<string, number>;

export async function getDeleted(): Promise<Deleted> {
  return (await getSetting<Deleted>(K_DELETED)) ?? {};
}

/** Remember a deletion (call right after the font is removed locally). */
export async function recordDeletion(id: string): Promise<void> {
  await setSetting(K_DELETED, { ...(await getDeleted()), [id]: Date.now() });
}

/** Forget deletions (server confirmed, or the fonts were restored). */
export async function clearDeletions(ids: readonly string[]): Promise<void> {
  const d = await getDeleted();
  let changed = false;
  for (const id of ids) if (id in d) { delete d[id]; changed = true; }
  if (changed) await setSetting(K_DELETED, d);
}
