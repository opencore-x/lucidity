import type { AbstractPowerSyncDatabase, Transaction } from '@powersync/common';
import type {
  Task,
  TaskOccurrence,
  TaskSyncAction,
  UpdateOccurrence,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { columnsFor, occurrenceFromRow, taskFromRow } from './task-rows';
import { occurrenceProjection } from './task-occurrence-source';
import { occurrenceColumns } from './task-schema';
import { writeRow, writeTask } from './task-persistence';

const DAY = 86_400_000;
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
export function recurrenceToday(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function recurrenceDate(
  anchor: string,
  frequency: NonNullable<Task['recurringFrequency']>,
  ordinal: number,
) {
  const start = new Date(`${anchor}T00:00:00Z`);
  if (frequency === 'daily' || frequency === 'weekly')
    return dateOnly(
      new Date(
        start.getTime() + ordinal * (frequency === 'weekly' ? 7 : 1) * DAY,
      ),
    );
  const first = new Date(
    Date.UTC(
      start.getUTCFullYear() + (frequency === 'yearly' ? ordinal : 0),
      start.getUTCMonth() + (frequency === 'monthly' ? ordinal : 0),
      1,
    ),
  );
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(start.getUTCDate(), last));
  return dateOnly(first);
}

function offsetAt(timestamp: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(timestamp));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)!.value);
  return (
    Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    ) - timestamp
  );
}
export function localOccurrenceReminder(
  dueDate: string,
  rule: Task['recurringReminder'],
  zone: string,
): Date | null {
  if (!rule) return null;
  const target =
    new Date(`${dueDate}T${rule.time}:00Z`).getTime() - rule.daysBefore * DAY;
  const offsets = [
    ...new Set([
      offsetAt(target - DAY, zone),
      offsetAt(target, zone),
      offsetAt(target + DAY, zone),
    ]),
  ];
  const matching = offsets
    .map((offset) => target - offset)
    .filter((candidate) => candidate + offsetAt(candidate, zone) === target);
  // PostgreSQL chooses standard time for ambiguous clocks, and the pre-gap offset for nonexistent clocks.
  return new Date(
    matching.length
      ? Math.max(...matching)
      : target - offsetAt(target - DAY, zone),
  );
}

async function writeClock(tx: Transaction, zone: string, today: string) {
  const stored = await tx.getOptional<{ today: string }>(
    'SELECT today FROM task_recurrence_clock WHERE id = ?',
    [zone],
  );
  if (stored?.today !== today)
    await tx.execute(
      'INSERT OR REPLACE INTO task_recurrence_clock(id, today) VALUES (?, ?)',
      [zone, today],
    );
}

export async function refreshLocalRecurrenceClock(
  database: AbstractPowerSyncDatabase,
  now = new Date(),
) {
  await database.writeTransaction(async (tx) => {
    await tx.execute(`DELETE FROM task_derived_occurrences WHERE NOT EXISTS (SELECT 1 FROM tasks t
      WHERE t.id = task_derived_occurrences.task_id AND t.deleted_at IS NULL
        AND t.recurring_frequency IS NOT NULL AND t.recurrence_version = task_derived_occurrences.version)`);
    const zones = await tx.getAll<{ zone: string }>(
      "SELECT DISTINCT coalesce(recurrence_time_zone, 'UTC') AS zone FROM tasks WHERE recurring_frequency IS NOT NULL AND deleted_at IS NULL",
    );
    for (const { zone } of zones)
      await writeClock(tx, zone, recurrenceToday(zone, now));
    await tx.execute(`DELETE FROM task_derived_occurrences WHERE due_date < (
      SELECT clock.today FROM tasks t JOIN task_recurrence_clock clock ON clock.id = coalesce(t.recurrence_time_zone, 'UTC')
      WHERE t.id = task_derived_occurrences.task_id
    ) OR EXISTS (SELECT 1 FROM task_occurrences o WHERE o.task_id = task_derived_occurrences.task_id
      AND o.version = task_derived_occurrences.version AND o.ordinal = task_derived_occurrences.ordinal)`);
    const series = (
      await tx.getAll<
        Record<string, unknown>
      >(`WITH ${occurrenceProjection} SELECT t.* FROM tasks t
      JOIN task_recurrence_clock clock ON clock.id = coalesce(t.recurrence_time_zone, 'UTC')
      WHERE t.recurring_frequency IS NOT NULL AND t.recurrence_anchor IS NOT NULL AND t.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM occurrence_rows o WHERE o.task_id = t.id AND o.version = t.recurrence_version
          AND o.state = 'pending' AND o.due_date >= clock.today)`)
    ).map(taskFromRow);
    for (const task of series) {
      if (!task.recurrenceAnchor || !task.recurringFrequency) continue;
      const zone = task.recurrenceTimeZone ?? 'UTC';
      const today = recurrenceToday(zone, now);
      const latest = await tx.getOptional<{ ordinal: number | null }>(
        "SELECT max(ordinal) AS ordinal FROM task_occurrences WHERE task_id = ? AND version = ? AND state IN ('completed', 'skipped')",
        [task.id, task.recurrenceVersion],
      );
      let ordinal = firstOrdinal(
        task.recurrenceAnchor,
        task.recurringFrequency,
        today,
        latest?.ordinal ?? 0,
      );
      // Only a derived next row is needed. A user command materializes the full SDK-owned forward window.
      for (
        let scanned = 0;
        scanned < 100_002 && ordinal <= 100_000;
        scanned++, ordinal++
      ) {
        const dueDate = recurrenceDate(
          task.recurrenceAnchor,
          task.recurringFrequency,
          ordinal,
        );
        if (
          dueDate < today ||
          (await tx.getOptional(
            'SELECT id FROM task_occurrences WHERE task_id = ? AND version = ? AND ordinal = ?',
            [task.id, task.recurrenceVersion, ordinal],
          ))
        )
          continue;
        const row: TaskOccurrence = {
          id: uuidv7(),
          taskId: task.id,
          version: task.recurrenceVersion ?? 1,
          ordinal,
          scheduledDate: dueDate,
          dueDate,
          state: 'pending',
          completedAt: null,
          oneTimeReminderAt: null,
          reminderAt: localOccurrenceReminder(
            dueDate,
            task.recurringReminder,
            zone,
          ),
          createdAt: now,
        };
        const entries = columnsFor(row, occurrenceColumns);
        await tx.execute(
          `INSERT INTO task_derived_occurrences (${entries.map(([key]) => key).join(',')}) VALUES (${entries.map(() => '?').join(',')})`,
          entries.map(([, value]) => value),
        );
        await tx.execute(
          'INSERT OR REPLACE INTO task_occurrence_aliases(id, task_id, version, ordinal) VALUES (?, ?, ?, ?)',
          [row.id, task.id, row.version, ordinal],
        );
        break;
      }
    }
  });
}

function firstOrdinal(
  anchor: string,
  frequency: NonNullable<Task['recurringFrequency']>,
  today: string,
  completedOrdinal = 0,
) {
  const start = new Date(`${anchor}T00:00:00Z`),
    date = new Date(`${today}T00:00:00Z`);
  return Math.max(
    0,
    completedOrdinal,
    frequency === 'daily'
      ? Math.floor((date.getTime() - start.getTime()) / DAY)
      : frequency === 'weekly'
        ? Math.trunc((date.getTime() - start.getTime()) / (7 * DAY))
        : frequency === 'monthly'
          ? (date.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            date.getUTCMonth() -
            start.getUTCMonth()
          : date.getUTCFullYear() - start.getUTCFullYear(),
  );
}

export async function prepareLocalRecurrence(
  previous: Task | null,
  requested: Task,
  tx: Transaction,
  metadata: string,
  now: Date,
): Promise<Task> {
  const next = { ...requested };
  if (!next.recurringFrequency || !next.dueDate) {
    next.recurringFrequency = null;
    next.recurringReminder = null;
    next.currentOccurrenceId = null;
    if (previous?.recurringFrequency) {
      next.reminderAt = null;
      next.dueDatePrecision = 'date';
      next.dueTimeZone = 'UTC';
    }
  } else if (
    !previous ||
    previous.recurringFrequency !== next.recurringFrequency ||
    previous.dueDate?.getTime() !== next.dueDate.getTime() ||
    previous.recurrenceAnchor !== next.recurrenceAnchor ||
    !previous.recurrenceAnchor
  ) {
    next.recurrenceAnchor =
      previous && previous.recurrenceAnchor !== next.recurrenceAnchor
        ? (next.recurrenceAnchor ?? dateOnly(next.dueDate))
        : !previous
          ? (next.recurrenceAnchor ?? dateOnly(next.dueDate))
          : dateOnly(next.dueDate);
    next.recurrenceVersion = (previous?.recurrenceVersion ?? 0) + 1;
    next.dueDate = new Date(`${next.recurrenceAnchor}T00:00:00Z`);
  }
  if (
    previous &&
    previous.recurrenceVersion === next.recurrenceVersion &&
    previous.reminderAt?.getTime() !== next.reminderAt?.getTime() &&
    next.currentOccurrenceId
  ) {
    await tx.execute(
      'UPDATE task_occurrences SET one_time_reminder_at = ?, _metadata = ? WHERE id = ?',
      [
        next.reminderAt?.toISOString() ?? null,
        metadata,
        next.currentOccurrenceId,
      ],
    );
  }
  return maintainLocalOccurrences(tx, next, metadata, now);
}

export async function maintainLocalOccurrences(
  tx: Transaction,
  task: Task,
  metadata: string,
  now: Date,
): Promise<Task> {
  if (task.deletedAt) return task;
  const today = recurrenceToday(task.recurrenceTimeZone ?? 'UTC', now);
  await writeClock(tx, task.recurrenceTimeZone ?? 'UTC', today);
  const rows = (
    await tx.getAll<Record<string, unknown>>(
      'SELECT * FROM task_occurrences WHERE task_id = ?',
      [task.id],
    )
  ).map(occurrenceFromRow);
  for (const occurrence of rows) {
    if (
      occurrence.state === 'pending' &&
      occurrence.dueDate >= today &&
      (!task.recurringFrequency ||
        occurrence.version !== task.recurrenceVersion)
    ) {
      occurrence.state = 'cancelled';
      occurrence.reminderAt = null;
      await writeRow(
        tx,
        'task_occurrences',
        occurrenceColumns,
        occurrence,
        metadata,
      );
    }
  }
  const frequency = task.recurringFrequency,
    anchor = task.recurrenceAnchor;
  if (!frequency || !anchor) return task;
  const version = task.recurrenceVersion ?? 1;
  const start = new Date(`${anchor}T00:00:00Z`),
    date = new Date(`${today}T00:00:00Z`);
  const first = Math.max(
    0,
    frequency === 'daily'
      ? Math.floor((date.getTime() - start.getTime()) / DAY)
      : frequency === 'weekly'
        ? Math.trunc((date.getTime() - start.getTime()) / (7 * DAY))
        : frequency === 'monthly'
          ? (date.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            date.getUTCMonth() -
            start.getUTCMonth()
          : date.getUTCFullYear() - start.getUTCFullYear(),
    ...rows
      .filter(
        (row) =>
          row.version === version &&
          ['completed', 'skipped'].includes(row.state),
      )
      .map((row) => row.ordinal),
  );
  const windowSize = { daily: 45, weekly: 16, monthly: 12, yearly: 3 }[
    frequency
  ];
  const existing = new Set(
    rows.filter((row) => row.version === version).map((row) => row.ordinal),
  );
  for (const ordinal of new Set([
    0,
    ...Array.from({ length: windowSize + 1 }, (_, i) => first + i),
  ])) {
    if (existing.has(ordinal)) continue;
    const dueDate = recurrenceDate(anchor, frequency, ordinal);
    const derived = await tx.getOptional<{ id: string }>(
      'SELECT id FROM task_derived_occurrences WHERE task_id = ? AND version = ? AND ordinal = ?',
      [task.id, version, ordinal],
    );
    const occurrence: TaskOccurrence = {
      id: derived?.id ?? uuidv7(),
      taskId: task.id,
      version,
      ordinal,
      scheduledDate: dueDate,
      dueDate,
      state:
        ordinal === 0 && task.status === 'completed' ? 'completed' : 'pending',
      completedAt:
        ordinal === 0 && task.status === 'completed' ? task.completedAt : null,
      oneTimeReminderAt: ordinal === 0 ? task.reminderAt : null,
      reminderAt: null,
      createdAt: now,
    };
    occurrence.reminderAt =
      occurrence.oneTimeReminderAt ??
      localOccurrenceReminder(
        dueDate,
        task.recurringReminder,
        task.recurrenceTimeZone ?? 'UTC',
      );
    await writeRow(
      tx,
      'task_occurrences',
      occurrenceColumns,
      occurrence,
      metadata,
      true,
    );
    await tx.execute(
      'INSERT OR REPLACE INTO task_occurrence_aliases(id, task_id, version, ordinal) VALUES (?, ?, ?, ?)',
      [occurrence.id, task.id, version, ordinal],
    );
    rows.push(occurrence);
  }
  for (const occurrence of rows) {
    if (occurrence.version !== version || occurrence.state !== 'pending')
      continue;
    const reminder =
      occurrence.oneTimeReminderAt ??
      localOccurrenceReminder(
        occurrence.dueDate,
        task.recurringReminder,
        task.recurrenceTimeZone ?? 'UTC',
      );
    if (reminder?.getTime() !== occurrence.reminderAt?.getTime()) {
      occurrence.reminderAt = reminder;
      await writeRow(
        tx,
        'task_occurrences',
        occurrenceColumns,
        occurrence,
        metadata,
      );
    }
  }
  const chosen = rows
    .filter(
      (row) =>
        row.version === version &&
        row.state === 'pending' &&
        row.dueDate >= today,
    )
    .sort(
      (a, b) => a.dueDate.localeCompare(b.dueDate) || a.ordinal - b.ordinal,
    )[0];
  if (!chosen) return task;
  return {
    ...task,
    currentOccurrenceId: chosen.id,
    dueDate: new Date(`${chosen.dueDate}T00:00:00Z`),
    dueDatePrecision: 'date',
    dueTimeZone: 'UTC',
    reminderAt: chosen.oneTimeReminderAt,
    completedAt: null,
    status:
      task.currentOccurrenceId === chosen.id ||
      (!task.currentOccurrenceId &&
        task.dueDate?.toISOString().slice(0, 10) === chosen.dueDate &&
        task.status !== 'completed')
        ? task.status
        : 'pending',
    updatedAt: now,
  };
}

export async function captureLocalOccurrence(
  tx: Transaction,
  taskId: string,
  action: Extract<TaskSyncAction, { kind: 'complete' | 'occurrence' }>,
) {
  if (!action.occurrenceId)
    throw new Error('Choose the occurrence to complete this repeating task.');
  let row = await tx.getOptional<Record<string, unknown>>(
    `WITH ${occurrenceProjection} SELECT * FROM occurrence_rows WHERE id = ? AND task_id = ?`,
    [action.occurrenceId, taskId],
  );
  if (!row) {
    const identity =
      action.occurrenceIdentity ??
      (await tx.getOptional<{ version: number; ordinal: number }>(
        'SELECT version, ordinal FROM task_occurrence_aliases WHERE id = ? AND task_id = ?',
        [action.occurrenceId, taskId],
      ));
    if (identity)
      row = await tx.getOptional<Record<string, unknown>>(
        `WITH ${occurrenceProjection} SELECT * FROM occurrence_rows WHERE task_id = ? AND version = ? AND ordinal = ?`,
        [taskId, identity.version, identity.ordinal],
      );
  }
  if (!row) throw new Error('This occurrence is not saved on the device yet.');
  const occurrence = occurrenceFromRow(row);
  if (occurrence.state === 'cancelled')
    throw new Error('This occurrence was cancelled by a series edit.');
  if (
    action.occurrenceIdentity &&
    (action.occurrenceIdentity.version !== occurrence.version ||
      action.occurrenceIdentity.ordinal !== occurrence.ordinal)
  )
    throw new Error('This occurrence’s identity has changed.');
  action.occurrenceIdentity = {
    version: occurrence.version,
    ordinal: occurrence.ordinal,
  };
  await tx.execute(
    'INSERT OR REPLACE INTO task_occurrence_aliases(id, task_id, version, ordinal) VALUES (?, ?, ?, ?)',
    [action.occurrenceId, taskId, occurrence.version, occurrence.ordinal],
  );
  return occurrence;
}
export async function updateLocalOccurrence(
  tx: Transaction,
  task: Task,
  occurrence: TaskOccurrence,
  data: UpdateOccurrence,
  metadata: string,
  now: Date,
): Promise<Task> {
  const next = {
    ...occurrence,
    ...data,
    completedAt:
      data.state === 'completed'
        ? (occurrence.completedAt ?? now)
        : data.state
          ? null
          : occurrence.completedAt,
  };
  next.reminderAt =
    next.oneTimeReminderAt ??
    localOccurrenceReminder(
      next.dueDate,
      task.recurringReminder,
      task.recurrenceTimeZone ?? 'UTC',
    );
  const exists = await tx.getOptional(
    'SELECT id FROM task_occurrences WHERE id = ?',
    [next.id],
  );
  await writeRow(
    tx,
    'task_occurrences',
    occurrenceColumns,
    next,
    metadata,
    !exists,
  );
  const projected = await maintainLocalOccurrences(tx, task, metadata, now);
  await writeTask(tx, projected, metadata);
  return projected;
}
