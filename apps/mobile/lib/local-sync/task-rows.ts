import {
  TaskSchema,
  ProjectSchema,
  MilestoneSchema,
  TaskOccurrenceSchema,
  type Task,
  type Project,
  type Milestone,
  type TaskOccurrence,
} from '@lucidity/shared';

const jsonFields = new Set([
  'previousIdentifiers',
  'captureContext',
  'recurringReminder',
  'previousKeys',
  'assignee',
]);
const dateFields = new Set([
  'dueDate',
  'reminderAt',
  'oneTimeReminderAt',
  'completedAt',
  'deletedAt',
  'reviewedAt',
  'activeTimerStartedAt',
  'createdAt',
  'updatedAt',
]);
export const snake = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const camel = (name: string) =>
  name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

export function valuesFromRow(
  row: Record<string, unknown>,
  dateOnlyDue = false,
) {
  const values: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    const field = camel(column);
    if (jsonFields.has(field) && typeof value === 'string')
      values[field] = JSON.parse(value);
    else if (
      dateFields.has(field) &&
      typeof value === 'string' &&
      !(dateOnlyDue && field === 'dueDate')
    ) {
      // Postgres timestamp-without-time-zone is UTC in Lucidity, on every device.
      values[field] = /(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(value)
        ? value
        : `${value.replace(' ', 'T')}Z`;
    } else if (field === 'isArchived')
      values[field] = value === true || value === 1 || value === '1';
    else if (field === 'userAccess' && value == null) continue;
    else values[field] = value;
  }
  return values;
}
export const taskFromRow = (row: Record<string, unknown>): Task => {
  const values = valuesFromRow(row);
  if (row.local_occurrence_id && !row.deleted_at) {
    values.currentOccurrenceId = row.local_occurrence_id;
    values.dueDate = `${row.local_occurrence_due}T00:00:00Z`;
    values.dueDatePrecision = 'date';
    values.dueTimeZone = 'UTC';
    values.reminderAt = valuesFromRow({
      reminder_at: row.local_occurrence_reminder,
    }).reminderAt;
    values.completedAt = null;
    if (row.current_occurrence_id !== row.local_occurrence_id)
      values.status = 'pending';
  }
  return TaskSchema.parse(values);
};
export const projectFromRow = (row: Record<string, unknown>): Project =>
  ProjectSchema.parse(valuesFromRow(row));
export const milestoneFromRow = (row: Record<string, unknown>): Milestone =>
  MilestoneSchema.parse(valuesFromRow(row));
export const occurrenceFromRow = (
  row: Record<string, unknown>,
): TaskOccurrence => TaskOccurrenceSchema.parse(valuesFromRow(row, true));

export function columnsFor(
  values: Record<string, unknown>,
  columns: Record<string, unknown>,
) {
  return Object.entries(values)
    .filter(
      ([key, value]) =>
        value !== undefined && (key === 'id' || snake(key) in columns),
    )
    .map(
      ([key, value]) =>
        [
          snake(key),
          value instanceof Date
            ? value.toISOString()
            : typeof value === 'boolean'
              ? Number(value)
              : jsonFields.has(key) && value !== null
                ? JSON.stringify(value)
                : value,
        ] as const,
    );
}
