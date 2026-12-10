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
}

export function planSync(local: readonly ProjectStamp[], remote: readonly ProjectStamp[]): SyncPlan {
  const plan: SyncPlan = { push: [], pull: [], same: [] };
  const remoteById = new Map(remote.map((r) => [r.id, r.updatedAt]));
  for (const l of local) {
    const r = remoteById.get(l.id);
    if (r === undefined || l.updatedAt > r) plan.push.push(l.id);
    else if (l.updatedAt < r) plan.pull.push(l.id);
    else plan.same.push(l.id);
    remoteById.delete(l.id);
  }
  for (const id of remoteById.keys()) plan.pull.push(id);
  return plan;
}
