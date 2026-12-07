import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import type { WorkerWorkspace, WorktreeOperation } from '@lucidity/shared';

/**
 * What get_worktrees, create_worktree and manage_worktree answer with. An agent reads
 * all of it as text, so it carries only what picks a worktree and settles a receipt.
 * Apps get the full snapshot over the room, which this does not touch.
 */
export const WORKTREE_PAGE = 40;
const RECENT_RECEIPTS = 10;
const DETAIL = 300;

export type ToolWorktree = Pick<WorkerWorkspace,
  'workerId' | 'repoId' | 'title' | 'shortName' | 'state' | 'setup' | 'branch' | 'port' | 'updatedAt' | 'error'> & { path?: string };
export type ToolCreation = { repoId: string; workerId: string; title?: string; state: 'creating' | 'ready' | 'failed'; message?: string };
export type WorktreeRecords = {
  repoIds: string[]; worktrees: ToolWorktree[]; operations: WorktreeOperation[]; creations: ToolCreation[];
};

export const worktreeQuerySchema = z.object({
  repoId: z.string().max(300).optional(),
  workerId: z.string().max(100).optional(),
  path: z.string().max(4096).optional(),
  archived: z.boolean().optional(),
  offset: z.number().int().min(0).optional(),
});
export type WorktreeQuery = z.infer<typeof worktreeQuerySchema>;

const canonical = (path: string) => {
  try { return realpathSync(path); } catch { return resolve(path); }
};
// Setup output ends with the failure; receipts start with it.
const entry = (worktree: ToolWorktree) => worktree.error && worktree.error.length > DETAIL
  ? { ...worktree, error: `…${worktree.error.slice(-DETAIL)}` } : worktree;
const receipt = <T extends { message?: string }>(item: T) => item.message && item.message.length > DETAIL
  ? { ...item, message: `${item.message.slice(0, DETAIL)}…` } : item;
const newestFirst = (a: { workerId: string }, b: { workerId: string }) => b.workerId.localeCompare(a.workerId);

/** The answer to a create, archive or delete: its receipt and the one worktree it concerns. */
export function worktreeReceiptAnswer(records: WorktreeRecords, made: { creation?: ToolCreation; operation?: WorktreeOperation }) {
  const workerId = made.creation?.workerId ?? made.operation?.workerId;
  return {
    nextWorkerId: uuidv7(),
    ...(made.creation ? { creation: receipt(made.creation) } : {}),
    ...(made.operation ? { operation: receipt(made.operation) } : {}),
    workers: records.worktrees.filter(w => w.workerId === workerId).map(entry),
  };
}

export function worktreeListAnswer(records: WorktreeRecords, query: WorktreeQuery = {}) {
  const inRepo = <T extends { repoId: string }>(items: T[]) => items.filter(item => !query.repoId || item.repoId === query.repoId);
  const wanted = query.path === undefined ? undefined : canonical(query.path);
  const named = query.workerId !== undefined || wanted !== undefined;
  const all = inRepo(records.worktrees);
  const matches = all.filter(w =>
    (query.workerId === undefined || w.workerId === query.workerId) &&
    (wanted === undefined || (w.path !== undefined && canonical(w.path) === wanted)) &&
    // Looking one up by name finds it whether or not it has been archived.
    (named && query.archived === undefined ? true : (w.state === 'archived') === (query.archived ?? false)))
    .sort(newestFirst);
  const offset = query.offset ?? 0;
  const next = offset + WORKTREE_PAGE;

  // A deleted worktree has no entry left, so its receipts are found by ID.
  const ids = named ? new Set([...matches.map(w => w.workerId), ...(wanted === undefined ? [query.workerId!] : [])]) : undefined;
  const concerns = (item: { workerId: string }) => !ids || ids.has(item.workerId);
  const operations = inRepo(records.operations).filter(concerns).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const creations = inRepo(records.creations).filter(concerns).sort(newestFirst);
  const pending = (op: WorktreeOperation) => op.state === 'waiting' || op.state === 'running';

  return {
    nextWorkerId: uuidv7(),
    repoIds: records.repoIds,
    total: { active: all.filter(w => w.state !== 'archived').length, archived: all.filter(w => w.state === 'archived').length },
    workers: matches.slice(offset, next).map(entry),
    ...(next < matches.length ? { nextOffset: next } : {}),
    operations: [...operations.filter(pending), ...operations.filter(op => !pending(op)).slice(0, RECENT_RECEIPTS)].map(receipt),
    creations: [...creations.filter(c => c.state === 'creating'), ...creations.filter(c => c.state !== 'creating').slice(0, RECENT_RECEIPTS)].map(receipt),
  };
}
