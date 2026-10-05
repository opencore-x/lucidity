import { column, Schema, Table } from '@powersync/common';

export const taskColumns = {
  user_id: column.text,
  project_id: column.text,
  milestone_id: column.text,
  parent_task_id: column.text,
  assignee_id: column.text,
  title: column.text,
  description: column.text,
  status: column.text,
  priority: column.integer,
  position: column.integer,
  task_number: column.integer,
  previous_identifiers: column.text,
  due_date: column.text,
  due_date_precision: column.text,
  due_time_zone: column.text,
  capture_context: column.text,
  capture_revision: column.integer,
  reminder_at: column.text,
  completed_at: column.text,
  deleted_at: column.text,
  deleted_by: column.text,
  deletion_batch_id: column.text,
  recurring_frequency: column.text,
  recurrence_anchor: column.text,
  recurrence_time_zone: column.text,
  recurrence_version: column.integer,
  current_occurrence_id: column.text,
  recurring_reminder: column.text,
  reviewed_at: column.text,
  active_timer_started_at: column.text,
  total_elapsed_seconds: column.integer,
  created_at: column.text,
  updated_at: column.text,
};

export const taskSyncSchema = new Schema({
  tasks: new Table(taskColumns, {
    trackMetadata: true,
    indexes: {
      project: ['project_id'],
      parent: ['parent_task_id'],
      milestone: ['milestone_id'],
    },
  }),
  task_sync_recoveries: new Table(
    {
      command: column.text,
      reason: column.text,
      status: column.integer,
      created_at: column.text,
    },
    { localOnly: true },
  ),
});
