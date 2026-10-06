import { occurrenceColumns } from './task-schema';

const fields = ['id', ...Object.keys(occurrenceColumns)];
/** Derived calendar rows disappear from every read as soon as their authorized task or rule disappears. */
export const occurrenceProjection = `occurrence_rows AS NOT MATERIALIZED (
  SELECT ${fields.map((field) => `o.${field}`).join(',')} FROM task_occurrences o
    JOIN tasks permitted ON permitted.id = o.task_id AND permitted.deleted_at IS NULL
  UNION ALL
  SELECT ${fields.map((field) => `d.${field}`).join(',')} FROM task_derived_occurrences d
    JOIN tasks permitted ON permitted.id = d.task_id AND permitted.deleted_at IS NULL
      AND permitted.recurring_frequency IS NOT NULL AND permitted.recurrence_version = d.version
    WHERE NOT EXISTS (SELECT 1 FROM task_occurrences canonical
      WHERE canonical.task_id = d.task_id AND canonical.version = d.version AND canonical.ordinal = d.ordinal)
)`;
