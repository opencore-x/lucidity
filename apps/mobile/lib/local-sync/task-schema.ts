import { column, Schema, Table } from '@powersync/common';

export const taskColumns = {
  user_id: column.text,
  project_id: column.text,
  milestone_id: column.text,
  parent_task_id: column.text,
  assignee_id: column.text,
  assignee: column.text,
  title: column.text,
  description: column.text,
  status: column.text,
  priority: column.integer,
  position: column.real,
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

export const projectColumns = {
  user_id: column.text,
  organization_id: column.text,
  name: column.text,
  key: column.text,
  previous_keys: column.text,
  color: column.text,
  description: column.text,
  is_archived: column.integer,
  ai_review_depth: column.text,
  visibility: column.text,
  user_access: column.text,
  created_at: column.text,
  updated_at: column.text,
};
export const milestoneColumns = {
  user_id: column.text,
  project_id: column.text,
  name: column.text,
  description: column.text,
  due_date: column.text,
  created_at: column.text,
  updated_at: column.text,
};
export const occurrenceColumns = {
  task_id: column.text,
  version: column.integer,
  ordinal: column.integer,
  scheduled_date: column.text,
  due_date: column.text,
  state: column.text,
  reminder_at: column.text,
  one_time_reminder_at: column.text,
  reminder_updated_at: column.text,
  completed_at: column.text,
  created_at: column.text,
};

export const taskSyncSchema = new Schema({
  tasks: new Table(taskColumns, {
    trackMetadata: true,
    indexes: {
      project: ['project_id'],
      parent: ['parent_task_id'],
      milestone: ['milestone_id'],
      due: ['due_date'],
    },
  }),
  projects: new Table(projectColumns, { trackMetadata: true }),
  milestones: new Table(milestoneColumns, {
    trackMetadata: true,
    indexes: { project: ['project_id'] },
  }),
  task_occurrences: new Table(occurrenceColumns, {
    trackMetadata: true,
    indexes: { task: ['task_id', 'version', 'ordinal'] },
  }),
  project_access: new Table({ user_access: column.text }),
  task_derived_occurrences: new Table(occurrenceColumns, {
    localOnly: true,
    indexes: { task: ['task_id', 'version', 'ordinal'] },
  }),
  task_occurrence_aliases: new Table(
    { task_id: column.text, version: column.integer, ordinal: column.integer },
    { localOnly: true },
  ),
  task_recurrence_clock: new Table({ today: column.text }, { localOnly: true }),
  task_sync_profile: new Table({ data: column.text }, { localOnly: true }),
  // Atomic handoff receipt from the separate project-input queue. Retained after
  // upload/rejection so a crash before that queue's acknowledgment cannot replay it.
  task_sync_project_captures: new Table(
    { command: column.text, project: column.text },
    { localOnly: true },
  ),
  task_sync_recoveries: new Table(
    {
      command: column.text,
      snapshot: column.text,
      retry_operation_id: column.text,
      reason: column.text,
      status: column.integer,
      created_at: column.text,
    },
    { localOnly: true },
  ),
});
