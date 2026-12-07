import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { DecisionItem } from '@lucidity/shared';
import { errorText } from '../src/errorText';
import type { DecisionStore } from '../src/decisionStore';

export function DecisionWarning({ text }: { text: string }) {
  return <p className="decision-warning"><TriangleAlert size={15} aria-hidden="true" /><span><span className="sr-only">Warning: </span>{text}</span></p>;
}

/** The whole task when there is one, otherwise the agent's longer text. */
export function DecisionDetail({ item, store, onOpenTask }: { item: DecisionItem; store: DecisionStore; onOpenTask?: (taskId: string) => void }) {
  const [loaded, setLoaded] = useState<Awaited<ReturnType<DecisionStore['readTask']>>>();
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!item.taskId) return;
    let live = true;
    setError('');
    store.readTask(item.taskId).then(value => { if (live) setLoaded(value); }, cause => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [item.taskId, store, attempt]);
  return <div className="decision-scroll decision-detail" tabIndex={0} role="region" aria-label="Details">
    <h3>{loaded?.task.title ?? item.title}</h3>
    {loaded && <p className="decision-muted">{loaded.task.status.replace('_', ' ')}</p>}
    {item.warning && <DecisionWarning text={item.warning} />}
    {!item.taskId ? <p className="decision-text">{item.detail}</p>
      : error ? <div className="decision-error" role="alert"><p>Could not load this task. {error}</p>
        <button type="button" className="decision-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>
      : !loaded ? <p className="decision-muted" role="status">Loading task…</p>
      : <>
        <h4>Description</h4>
        {loaded.task.description ? <p className="decision-text">{loaded.task.description}</p> : <p className="decision-muted">No description.</p>}
        <h4>Comments</h4>
        {!loaded.comments.length && <p className="decision-muted">No comments.</p>}
        {loaded.comments.map(comment => <article className="decision-comment" key={comment.id}>
          <small>{comment.authorName ?? (comment.authorKind === 'agent' ? 'Lucid' : 'You')} · {new Date(comment.createdAt).toLocaleDateString()}</small>
          <p className="decision-text">{comment.content}</p>
        </article>)}
        {onOpenTask && <button type="button" className="decision-button decision-open-task" onClick={() => onOpenTask(item.taskId!)}>Open full task</button>}
      </>}
  </div>;
}
