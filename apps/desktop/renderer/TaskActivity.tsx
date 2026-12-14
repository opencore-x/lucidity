import { useEffect, useState, type ReactNode } from 'react';
import { History, MessageSquare, Plus } from 'lucide-react';
import type { Comment, TaskActivityPage, TaskEvent } from '@lucidity/shared';
import { api, errorText } from './api';

const fields: Record<TaskEvent['changes'][number]['field'], string> = {
  title: 'title', description: 'description', status: 'status', dueDate: 'due date',
  reminderAt: 'reminder', recurringFrequency: 'repeat', projectId: 'project',
  milestoneId: 'milestone', parentTaskId: 'parent task', assigneeId: 'assignee',
  priority: 'priority', recurringReminder: 'repeating reminder', recurrenceTimeZone: 'repeat time zone',
};

function eventAction(event: TaskEvent) {
  switch (event.type) {
    case 'created': return 'created this task';
    case 'deleted': return 'moved this task to Trash';
    case 'restored': return 'restored this task';
    case 'occurrence': {
      const status = event.changes.find(change => change.field === 'status')?.to;
      const verb = status === 'completed' ? 'completed' : status === 'skipped' ? 'skipped' : status === 'pending' ? 'reopened' : 'updated';
      const date = event.occurrenceDate && new Date(`${event.occurrenceDate}T12:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });
      return date ? `${verb} the ${date} occurrence` : `${verb} an occurrence`;
    }
    case 'updated': {
      const status = event.changes.length === 1 && event.changes[0].field === 'status' ? event.changes[0] : undefined;
      if (status?.to === 'completed') return 'completed this task';
      if (status?.from === 'completed') return 'reopened this task';
      const changed = [...new Set(event.changes.map(change => fields[change.field]))];
      return changed.length ? `updated ${changed.join(', ')}` : 'updated this task';
    }
  }
}

function actorName(event: TaskEvent) {
  if (event.actorHandle) return `@${event.actorHandle}`;
  return event.actorName || (event.actorKind === 'system' ? 'Lucidity' : event.actorKind === 'agent' ? 'Agent' : 'Unknown actor');
}

function agentAttribution(record: Pick<Comment, 'agentProvider' | 'agentModel' | 'agentClient'>) {
  const provider = record.agentProvider === 'codex' ? 'Codex' : record.agentProvider === 'claude' ? 'Claude' : '';
  return [provider, record.agentModel, record.agentClient].filter(Boolean).join(' · ') || 'Agent';
}

export function TaskActivity({ id, revision, comments, commentsLoading, commentsError, onRetryComments, composer }: {
  id: string;
  revision: number;
  comments: Comment[];
  commentsLoading: boolean;
  commentsError: string;
  onRetryComments: () => void;
  composer: ReactNode;
}) {
  const [page, setPage] = useState<TaskActivityPage>({ events: [], nextCursor: null });
  const [request, setRequest] = useState<{ revision: number; cursor?: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cursor = request?.revision === revision ? request.cursor : undefined;
  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError('');
    void api.request('taskActivity', { id, cursor }).then(next => {
      if (stale) return;
      setPage(previous => ({
        events: cursor ? [...new Map([...previous.events, ...next.events].map(event => [event.id, event])).values()] : next.events,
        nextCursor: next.nextCursor,
      }));
    }, cause => { if (!stale) setError(errorText(cause)); }).finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [id, revision, request, cursor]);

  const entries = [
    ...comments.map(comment => ({ kind: 'comment' as const, at: comment.createdAt, id: comment.id, comment })),
    ...page.events.map(event => ({ kind: 'event' as const, at: event.createdAt, id: event.id, event })),
  ].sort((left, right) => new Date(right.at).getTime() - new Date(left.at).getTime() || right.id.localeCompare(left.id));

  return <section className="task-activity" aria-label="Activity">
    <h2>Activity</h2>
    {composer}
    <div aria-busy={loading || commentsLoading}>
      {!entries.length && !loading && !commentsLoading && !commentsError && !error && <p className="personal-hint">No activity yet.</p>}
      {entries.length > 0 && <ol className="task-activity-list">
        {entries.map(entry => {
          const comment = entry.kind === 'comment' ? entry.comment : undefined;
          const event = entry.kind === 'event' ? entry.event : undefined;
          const Icon = comment ? MessageSquare : event?.type === 'created' ? Plus : History;
          const name = entry.kind === 'comment'
            ? entry.comment.authorHandle ? `@${entry.comment.authorHandle}` : entry.comment.authorName || (entry.comment.authorKind === 'agent' ? 'Agent' : 'Unknown author')
            : actorName(entry.event);
          const via = comment?.authorKind === 'agent' ? agentAttribution(comment) : event?.actorKind === 'agent' ? agentAttribution(event) : '';
          const date = new Date(entry.at);
          return <li key={`${entry.kind}:${entry.id}`}>
            <span className="task-activity-icon" aria-hidden="true"><Icon size={14} /></span>
            <div className="task-activity-entry">
              <div className="task-activity-meta">
                <strong>{name}</strong>
                {via && <span className="task-activity-agent">via {via}</span>}
                {event && <span>{eventAction(event)}</span>}
                <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </div>
              {comment && <p>{comment.content}</p>}
            </div>
          </li>;
        })}
      </ol>}
    </div>
    {commentsError && <div className="task-activity-error"><p className="personal-error" role="alert">Could not load comments. {commentsError}</p>
      <button onClick={onRetryComments}>Retry comments</button></div>}
    {loading && <p className="personal-hint" role="status">Loading activity…</p>}
    {error && <div className="task-activity-error"><p className="personal-error" role="alert">Could not load activity. {error}</p>
      <button onClick={() => setRequest({ revision, cursor })}>Retry activity</button></div>}
    {page.nextCursor && !error && <button disabled={loading} onClick={() => setRequest({ revision, cursor: page.nextCursor ?? undefined })}>Load older activity</button>}
  </section>;
}
