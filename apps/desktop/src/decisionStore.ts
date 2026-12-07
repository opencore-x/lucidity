import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import {
  DecisionStateSchema, clearDecision, decisionKey, emptyDecisionState, markDecision, pendingChanges, undoDecision,
  type Comment, type DecisionChange, type DecisionSet, type Task,
} from '@lucidity/shared';
import type { DesktopBridge } from './protocol.js';
import { errorText } from './errorText.js';

const RecordSchema = z.object({
  state: DecisionStateSchema,
  errors: z.record(z.string(), z.string()).default({}),
  /** Comment ids chosen before sending, so a retry cannot post twice. */
  comments: z.record(z.string(), z.string()).default({}),
  /** Items whose task the latest Apply completed. */
  undoable: z.array(z.string()).default([]),
});
export type DecisionRecord = z.infer<typeof RecordSchema>;

const without = (values: Record<string, string>, key: string) =>
  Object.fromEntries(Object.entries(values).filter(([entry]) => entry !== key));

function taskIds(set: DecisionSet) {
  return new Map(set.groups.flatMap(group => group.items.flatMap(item =>
    item.taskId ? [[decisionKey(group.id, item.id), item.taskId] as const] : [])));
}

/** One instance per signed-in account. Marks stay on this computer; only Apply and Undo write tasks. */
export class DecisionStore {
  private records = new Map<string, DecisionRecord>();
  private running = new Set<string>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private disposed = false;
  private unsaved = false;

  constructor(readonly accountId: string, private bridge: Pick<DesktopBridge, 'request'>,
    private storage?: Pick<Storage, 'getItem' | 'setItem'>) {}

  getSnapshot = () => this.revision;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  start() { this.disposed = false; }
  /** Stops an Apply in progress before it reaches the next task. */
  dispose() { this.disposed = true; }

  get storageError() {
    return this.unsaved ? 'Your marks are kept in this window, but could not be saved for restart.' : undefined;
  }

  record(setId: string): DecisionRecord {
    let record = this.records.get(setId);
    if (record) return record;
    record = { state: emptyDecisionState(), errors: {}, comments: {}, undoable: [] };
    try {
      const saved = RecordSchema.safeParse(JSON.parse(this.storage?.getItem(this.key(setId)) ?? 'null'));
      if (saved.success) record = saved.data;
    } catch { /* Unreadable marks must not hide the cards. */ }
    this.records.set(setId, record);
    return record;
  }

  applying(setId: string) { return this.running.has(setId); }

  locked(setId: string, key: string) {
    return this.running.has(setId) || this.record(setId).state.applied.includes(key);
  }

  mark(setId: string, key: string, choiceId: string): boolean {
    if (this.locked(setId, key)) return false;
    this.patch(setId, record => ({ state: markDecision(record.state, key, choiceId), errors: without(record.errors, key) }));
    return true;
  }

  clear(setId: string, key: string) {
    if (this.locked(setId, key)) return;
    this.patch(setId, record => ({ state: clearDecision(record.state, key), errors: without(record.errors, key) }));
  }

  canUndoMark(setId: string) {
    const { state } = this.record(setId);
    return !this.running.has(setId) && state.history.some(key => !state.applied.includes(key));
  }

  /** The latest mark in this group, or the latest anywhere once the card has moved to a new group. */
  undoMark(setId: string, groupId: string): string | undefined {
    if (!this.canUndoMark(setId)) return;
    const { state } = this.record(setId);
    let result = undoDecision(state, groupId);
    if (!result.key) {
      const last = [...state.history].reverse().find(key => !state.applied.includes(key));
      if (last) result = undoDecision(state, last.split('/')[0]!);
    }
    const { key } = result;
    if (!key) return;
    this.patch(setId, record => ({ state: result.state, errors: without(record.errors, key) }));
    return key;
  }

  async apply(set: DecisionSet): Promise<void> {
    if (this.running.has(set.id) || this.disposed) return;
    this.running.add(set.id);
    this.emit();
    let completedAny = false;
    try {
      for (const change of pendingChanges(set, this.record(set.id).state)) {
        if (this.disposed) break;
        try {
          const completed = await this.applyChange(set.id, change);
          if (completed === undefined) break;
          this.patch(set.id, record => ({
            state: { ...record.state, applied: [...record.state.applied, change.key] },
            errors: without(record.errors, change.key),
            ...(completed ? { undoable: [...(completedAny ? record.undoable : []), change.key] } : {}),
          }));
          completedAny ||= completed;
        } catch (cause) {
          this.patch(set.id, record => ({ errors: { ...record.errors, [change.key]: `Not applied: ${errorText(cause)}` } }));
        }
      }
    } finally {
      this.running.delete(set.id);
      this.emit();
    }
  }

  /** Whether this call completed the task, or undefined once the account is gone. */
  private async applyChange(setId: string, change: DecisionChange): Promise<boolean | undefined> {
    const task = await this.bridge.request('taskGet', { id: change.taskId });
    if (this.disposed) return;
    if (task.recurringFrequency) throw Error('this task repeats. Complete the right occurrence in Tasks.');
    // The comment is saved first, so a task is never closed without its reason.
    if (change.comment) {
      const draftId = this.record(setId).comments[change.key] ?? uuidv7();
      this.patch(setId, record => ({ comments: { ...record.comments, [change.key]: draftId } }));
      await this.bridge.request('taskCommentCreate', { id: change.taskId, draftId, content: change.comment });
      if (this.disposed) return;
    }
    if (task.status === 'completed') return false;
    await this.bridge.request('taskComplete', { id: change.taskId, state: 'completed' });
    return true;
  }

  /** Reopen the tasks the latest Apply completed. Their comments stay. */
  async undoApplied(set: DecisionSet): Promise<void> {
    if (this.running.has(set.id) || this.disposed) return;
    this.running.add(set.id);
    this.emit();
    const tasks = taskIds(set);
    try {
      for (const key of this.record(set.id).undoable) {
        if (this.disposed) break;
        const taskId = tasks.get(key);
        if (!taskId) continue;
        try {
          const task = await this.bridge.request('taskGet', { id: taskId });
          if (task.recurringFrequency) throw Error('this task now repeats. Reopen it in Tasks.');
          if (this.disposed) break;
          if (task.status === 'completed') await this.bridge.request('taskComplete', { id: taskId, state: 'pending' });
          // Another item can point at the same task, and none of them is applied any more.
          const reopened = (entry: string) => tasks.get(entry) === taskId;
          this.patch(set.id, record => ({
            state: { ...record.state, applied: record.state.applied.filter(entry => !reopened(entry)) },
            errors: without(record.errors, key),
            undoable: record.undoable.filter(entry => !reopened(entry)),
          }));
        } catch (cause) {
          this.patch(set.id, record => ({ errors: { ...record.errors, [key]: `Not undone: ${errorText(cause)}` } }));
        }
      }
    } finally {
      this.running.delete(set.id);
      this.emit();
    }
  }

  async readTask(id: string): Promise<{ task: Task; comments: Comment[] }> {
    const [task, comments] = await Promise.all([
      this.bridge.request('taskGet', { id }),
      this.bridge.request('taskComments', { id }),
    ]);
    return { task, comments };
  }

  private key(setId: string) { return `decisions:${this.accountId}:${setId}`; }

  private patch(setId: string, change: (record: DecisionRecord) => Partial<DecisionRecord>) {
    const record = this.record(setId);
    const next = { ...record, ...change(record) };
    this.records.set(setId, next);
    try {
      this.storage?.setItem(this.key(setId), JSON.stringify(next));
      this.unsaved = false;
    } catch { this.unsaved = true; }
    this.emit();
  }

  private emit() {
    this.revision++;
    this.listeners.forEach(listener => listener());
  }
}
