// Pure sync planning: newest edit wins per project.

export interface ProjectStamp {
  id: string;
  updatedAt: number;
}

export interface SyncPlan {
  /** Local is newer or missing on the server: upload. */
  push: string[];
  /** Server is newer or missing here: download. */
  pull: string[];
  /** Same edit time on both sides. */
  same: string[];
  /** Deleted on this device: delete on the server too (never pulled back). */
  remove: string[];
}

export function planSync(local: readonly ProjectStamp[], remote: readonly ProjectStamp[], deleted: ReadonlySet<string> = new Set()): SyncPlan {
  const plan: SyncPlan = { push: [], pull: [], same: [], remove: [] };
  const remoteById = new Map(remote.map((r) => [r.id, r.updatedAt]));
  // A font deleted here stays deleted: the server copy is removed, not pulled. (Ids are random, so a
  // deleted id never comes back as a different font; a local copy with the same id still wins.)
  const localIds = new Set(local.map((l) => l.id));
  for (const id of deleted) if (!localIds.has(id) && remoteById.has(id)) plan.remove.push(id);
  for (const l of local) {
    const r = remoteById.get(l.id);
    if (r === undefined || l.updatedAt > r) plan.push.push(l.id);
    else if (l.updatedAt < r) plan.pull.push(l.id);
    else plan.same.push(l.id);
    remoteById.delete(l.id);
  }
  for (const id of remoteById.keys()) if (!deleted.has(id)) plan.pull.push(id);
  return plan;
}
