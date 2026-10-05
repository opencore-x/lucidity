import { column, Schema, Table } from '@powersync/common';
export function makeSchema(upgraded = false) {
  return new Schema({
    projects: new Table({ owner_id: column.text, title: column.text }),
    tasks: new Table(
      {
        owner_id: column.text,
        project_id: column.text,
        parent_task_id: column.text,
        title: column.text,
        description: column.text,
        status: column.text,
        priority: column.integer,
        due_date: column.text,
        recurring_frequency: column.text,
        occurrence_id: column.text,
        ...(upgraded ? { notes: column.text } : {}),
      },
      { indexes: { project: ['project_id'] }, trackMetadata: true },
    ),
    rejected: new Table(
      { payload: column.text, reason: column.text },
      { localOnly: true },
    ),
  });
}
