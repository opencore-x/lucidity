import { SNOOZE_REMINDER_MS, TaskSyncAckSchema, taskSyncRequest, type Task } from '@lucidity/shared';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { z } from 'zod';
import { withRequestTimeout } from './request-timeout';

/**
 * Both buttons open the app. A button that does not is never delivered to JavaScript once
 * the app has been closed, so the notification would disappear with nothing done.
 */
export const REMINDER_BUTTONS = [
  { identifier: 'complete', buttonTitle: 'Complete', options: { opensAppToForeground: true } },
  { identifier: 'snooze', buttonTitle: 'Snooze 1 hour', options: { opensAppToForeground: true } },
];

const Payload = z.object({
  taskId: z.uuid(),
  occurrenceId: z.uuid().nullish(),
  /** The reminder time that was notified. */
  reminderAt: z.iso.datetime(),
  deliveryId: z.uuid().optional(),
  /** Set by a server push. */
  accountId: z.uuid().optional(),
  /** Set by a reminder this phone scheduled itself. */
  owner: z.string().min(1).optional(),
}).refine((value) => value.accountId || value.owner);

export type ReminderTarget = {
  action: 'complete' | 'snooze';
  /** Names this one notified reminder. */
  key: string;
  taskId: string;
  occurrenceId?: string;
  reminderAt: string;
  accountId?: string;
  owner?: string;
};

export const isReminderButton = (actionIdentifier: string) =>
  REMINDER_BUTTONS.some((button) => button.identifier === actionIdentifier);

export function reminderTarget(actionIdentifier: string, data: unknown): ReminderTarget | null {
  const parsed = Payload.safeParse(data);
  if (!parsed.success || !isReminderButton(actionIdentifier)) return null;
  const { taskId, reminderAt, deliveryId, accountId, owner } = parsed.data;
  const occurrenceId = parsed.data.occurrenceId ?? undefined;
  return {
    action: actionIdentifier as ReminderTarget['action'],
    key: deliveryId ?? `${taskId}|${occurrenceId ?? ''}|${reminderAt}`,
    taskId, occurrenceId, reminderAt, accountId, owner,
  };
}

/** The same notification always uploads under the same id, so the server applies it once. */
export function reminderOperationId(key: string): string {
  const hex = bytesToHex(sha256(utf8ToBytes(`reminder-complete:${key}`)));
  // Version 8 is the UUID layout reserved for application-defined values.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export type ReminderOutcome =
  | { ok: true; message: string }
  | { ok: false; title: string; message: string; retry: boolean };

export type ReminderActionDeps = {
  /** False once the account that tapped is no longer signed in. */
  current: () => boolean;
  ownedBy: (target: ReminderTarget) => Promise<boolean>;
  /** Saved tasks on this phone, when local sync is on. */
  local: null | {
    find: (id: string) => Promise<Pick<Task, 'recurringFrequency'> | null>;
    occurrence: (id: string, occurrenceId: string) => Promise<unknown>;
    complete: (id: string, state: 'completed', occurrenceId?: string) => Promise<unknown>;
  };
  fetch: (path: string, request: RequestInit) => Promise<Response>;
  /** Set the next alert when this phone, not the server, schedules reminders. */
  rescheduleLocal: (target: ReminderTarget, task: Task, until: Date) => Promise<void>;
  now?: () => number;
};

const REQUEST_TIMEOUT = 15_000;
const CHANGED = 'This reminder has changed since it was sent.';
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const failureTitle = (target: ReminderTarget) => target.action === 'complete' ? 'Not completed' : 'Not snoozed';
const refusal = (target: ReminderTarget, reason: string, retry = false): ReminderOutcome =>
  ({ ok: false, title: failureTitle(target), message: `${reason} Nothing was changed.`, retry });
/** The request left the phone and no usable answer came back, so either result is possible. */
const unconfirmed: ReminderOutcome = {
  ok: false, title: 'Couldn’t confirm', retry: true,
  message: 'Lucidity didn’t get an answer from the server. Try again. It won’t be applied twice.',
};

async function send(deps: ReminderActionDeps, path: string, request: RequestInit) {
  return withRequestTimeout(new AbortController().signal, async (signal) => {
    const response = await deps.fetch(path, { ...request, signal });
    const body: unknown = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body };
  }, REQUEST_TIMEOUT);
}

function rejected(target: ReminderTarget, status: number, body: unknown): ReminderOutcome {
  if (status === 408 || status === 429 || status >= 500) return unconfirmed;
  if (status === 401) return refusal(target, 'Sign in again.', true);
  const { error, code } = (body ?? {}) as { error?: unknown; code?: unknown };
  if (code === 'OCCURRENCE_REQUIRED') return refusal(target, CHANGED);
  return refusal(target, typeof error === 'string'
    ? `${error.replace(/[.\s]+$/, '')}.` : `The server refused this (${status}).`);
}

async function complete(target: ReminderTarget, deps: ReminderActionDeps): Promise<ReminderOutcome | null> {
  const { taskId, occurrenceId } = target;
  if (deps.local) {
    try {
      const task = await deps.local.find(taskId);
      const saved = task && (!occurrenceId
        || await deps.local.occurrence(taskId, occurrenceId).then(() => true, () => false));
      if (task && saved) {
        // Without an occurrence the local store would complete whichever one is current now.
        if (!occurrenceId && task.recurringFrequency) return refusal(target, CHANGED);
        if (!deps.current()) return null;
        await deps.local.complete(taskId, 'completed', occurrenceId);
        return { ok: true, message: 'Completed, saved on this phone' };
      }
    } catch (error) {
      return refusal(target, error instanceof Error ? error.message : 'This phone could not save it.', true);
    }
    // Not downloaded yet, so ask the server about this exact occurrence.
  }
  const operationId = reminderOperationId(target.key);
  const { path, ...request } = taskSyncRequest({ version: 1, operationId,
    action: { kind: 'complete', taskId, state: 'completed', ...(occurrenceId ? { occurrenceId } : {}) } });
  if (!deps.current()) return null;
  const response = await send(deps, path, request);
  if (!response.ok) return rejected(target, response.status, response.body);
  return TaskSyncAckSchema.safeParse(response.body).data?.operationId === operationId
    ? { ok: true, message: 'Completed' }
    : unconfirmed;
}

async function snooze(target: ReminderTarget, deps: ReminderActionDeps, until: string,
  forget: () => void): Promise<ReminderOutcome | null> {
  if (!deps.current()) return null;
  const response = await send(deps, `/api/tasks/${target.taskId}/reminder/snooze`, { method: 'POST',
    body: JSON.stringify({ occurrenceId: target.occurrenceId, from: target.reminderAt, until }) });
  if (!response.ok) {
    if ((response.body as { code?: unknown } | null)?.code === 'SNOOZE_EXPIRED') forget();
    return rejected(target, response.status, response.body);
  }
  const task = response.body as Task | null;
  if (task?.id !== target.taskId) return unconfirmed;
  try {
    await deps.rescheduleLocal(target, task, new Date(until));
  } catch {
    return { ok: false, title: 'Alert not set', retry: true,
      message: `The reminder moved to ${clock(until)}, but this phone couldn’t set the alert.` };
  }
  return { ok: true, message: `Snoozed until ${clock(until)}` };
}

/** One per app process: a response delivered twice, or tapped twice, runs once. */
export function createReminderActions() {
  const running = new Set<string>();
  const finished = new Set<string>();
  const snoozeTimes = new Map<string, string>();
  /** Resolves null when there is nothing to tell anyone. */
  return async function run(target: ReminderTarget, deps: ReminderActionDeps): Promise<ReminderOutcome | null> {
    const id = `${target.key}|${target.action}`;
    if (finished.has(id) || running.has(target.key)) return null;
    running.add(target.key);
    // Fixed at the first tap, so a retry asks for the same time.
    const until = snoozeTimes.get(target.key)
      ?? new Date((deps.now?.() ?? Date.now()) + SNOOZE_REMINDER_MS).toISOString();
    if (target.action === 'snooze') snoozeTimes.set(target.key, until);
    try {
      let owned: boolean;
      try {
        owned = await withRequestTimeout(new AbortController().signal, () => deps.ownedBy(target), REQUEST_TIMEOUT);
      } catch {
        return refusal(target, 'Lucidity couldn’t check your account. Check your connection.', true);
      }
      if (!deps.current()) return null;
      if (!owned) return refusal(target, 'This reminder belongs to another account.');
      const outcome = target.action === 'complete'
        ? await complete(target, deps)
        : await snooze(target, deps, until, () => snoozeTimes.delete(target.key));
      if (outcome?.ok) finished.add(id);
      return outcome;
    } catch {
      return deps.current() ? unconfirmed : null;
    } finally {
      running.delete(target.key);
    }
  };
}
