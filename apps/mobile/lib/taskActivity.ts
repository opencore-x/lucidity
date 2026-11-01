import type { Comment, TaskEvent, TaskActivityChange } from '@lucidity/shared';

export type TaskTimelineEntry =
  | { kind: 'comment'; id: string; at: Date; comment: Comment }
  | { kind: 'event'; id: string; at: Date; event: TaskEvent };

/** Stable chronology, including pages that overlap after a refresh. */
export function taskTimeline(comments: Comment[], events: TaskEvent[]): TaskTimelineEntry[] {
  const entries = new Map<string, TaskTimelineEntry>();
  for (const comment of comments) entries.set(`comment:${comment.id}`, {
    kind: 'comment', id: `comment:${comment.id}`, at: new Date(comment.createdAt), comment,
  });
  for (const event of events) entries.set(`event:${event.id}`, {
    kind: 'event', id: `event:${event.id}`, at: new Date(event.createdAt), event,
  });
  return [...entries.values()].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

export function activityActorParts(event: TaskEvent): { name: string; attribution: string } {
  if (event.actorKind === 'system') return { name: 'Lucidity', attribution: '' };
  if (event.actorKind === 'unknown') return { name: 'Unknown actor', attribution: '' };
  const name = event.actorHandle ? `@${event.actorHandle}` : event.actorName || 'Former member';
  if (event.actorKind !== 'agent') return { name, attribution: '' };
  const agent = event.agentModel || (event.agentProvider === 'codex' ? 'Codex'
    : event.agentProvider === 'claude' ? 'Claude' : 'AI');
  return { name, attribution: ` via ${agent}${event.agentClient ? ` (${event.agentClient})` : ''}` };
}

export function activityActorLabel(event: TaskEvent): string {
  const { name, attribution } = activityActorParts(event);
  return name + attribution;
}

const fieldNames: Record<TaskActivityChange['field'], string> = {
  title: 'title', description: 'description', status: 'status', dueDate: 'due date',
  reminderAt: 'reminder', recurringFrequency: 'repeat', projectId: 'project',
  milestoneId: 'milestone', parentTaskId: 'parent task', assigneeId: 'assignee', priority: 'priority',
  recurringReminder: 'repeating reminder', recurrenceTimeZone: 'repeat timezone',
};
const readable = (value: unknown) => String(value ?? 'none').replaceAll('_', ' ');
const shortTitle = (value: unknown) => {
  const text = String(value ?? '').replace(/\s+/g, ' ');
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
};

export function activityChangeLabel(change: TaskActivityChange, locale?: string): string {
  const field = fieldNames[change.field];
  if (change.field === 'description') return 'edited the description';
  if (change.field === 'recurringReminder') return change.to === null ? 'removed the repeating reminder' : 'changed the repeating reminder';
  if (change.field === 'title') return `changed the title to “${shortTitle(change.to)}”`;
  if (change.field === 'status') {
    if (change.to === 'completed') return 'completed this task';
    if (change.from === 'completed') return `reopened this task (${readable(change.to)})`;
    return `changed status to ${readable(change.to)}`;
  }
  if (change.field === 'dueDate' || change.field === 'reminderAt') {
    if (change.to === null) return `removed the ${field}`;
    const options: Intl.DateTimeFormatOptions = change.field === 'reminderAt'
      ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' };
    const format = (value: string | number) => new Date(value).toLocaleString(locale, options);
    const to = format(change.to);
    if (change.from === null) return `set the ${field} to ${to}`;
    const from = format(change.from);
    return from === to ? `updated the ${field} (${to})` : `changed the ${field}: ${from} → ${to}`;
  }
  if (change.field === 'priority') return `changed priority: ${change.from} → ${change.to}`;
  if (change.field === 'recurringFrequency') {
    return change.to === null ? 'stopped repeating' : `set repeat to ${readable(change.to)}`;
  }
  return `${change.to === null ? 'removed' : 'changed'} the ${field}`;
}

export function activitySummary(event: TaskEvent, locale?: string): string {
  if (event.type === 'created') return 'created this task';
  if (event.type === 'deleted') return 'moved this task to Trash';
  if (event.type === 'restored') return 'restored this task';
  if (event.type === 'occurrence') {
    const state = event.changes.find((change) => change.field === 'status')?.to;
    const date = event.occurrenceDate ? new Date(`${event.occurrenceDate}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'medium' }) : '';
    return `${state === 'completed' ? 'completed' : state === 'skipped' ? 'skipped' : state === 'pending' ? 'reopened' : 'rescheduled'} the ${date} occurrence`;
  }
  if (event.changes.length === 1) return activityChangeLabel(event.changes[0]!, locale);
  return `updated ${event.changes.map((change) => fieldNames[change.field]).join(', ')}`;
}
