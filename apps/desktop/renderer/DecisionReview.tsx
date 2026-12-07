import { Undo2 } from 'lucide-react';
import { DECISION_SKIP, decisionKey, decisionReport, groupProgress, pendingChanges, type DecisionSet } from '@lucidity/shared';
import type { DecisionStore } from '../src/decisionStore';

const changes = (count: number) => `${count} ${count === 1 ? 'change' : 'changes'}`;

/** Where marks become changes, and only when Apply is pressed. */
export function DecisionReview({ set, store, onOpen, onNext, onUndoMark, onReport }: {
  set: DecisionSet; store: DecisionStore; onOpen: (key: string) => void; onNext?: () => void; onUndoMark: () => void;
  onReport: (text: string) => void;
}) {
  const { state, errors, undoable } = store.record(set.id);
  const applying = store.applying(set.id);
  const pending = pendingChanges(set, state).length;
  return <>
    <div className="decision-scroll">
      {set.groups.map(group => {
        const progress = groupProgress(group, state);
        const rows = group.items.map(item => {
          const key = decisionKey(group.id, item.id);
          return { item, key, choice: group.choices.find(choice => choice.id === state.marks[key]) };
        });
        const skipped = rows.filter(row => state.marks[row.key] === DECISION_SKIP);
        const effects = rows.filter(row => row.choice?.effect === 'complete_task' || state.applied.includes(row.key));
        return <section key={group.id} className="decision-review-group" aria-label={group.title}>
          <h4>{group.title}</h4>
          <dl className="decision-counts">
            {group.choices.map(choice => <div key={choice.id}><dt>{choice.label}</dt><dd>{progress.byChoice[choice.id]}</dd></div>)}
            <div><dt>Skipped</dt><dd>{progress.skipped}</dd></div>
            {progress.left > 0 && <div><dt>Not decided</dt><dd>{progress.left}</dd></div>}
          </dl>
          {effects.length > 0 && <ul className="decision-changes">{effects.map(({ item, key }) => <li key={key}>
            <button type="button" onClick={() => onOpen(key)}>
              <span>{item.title}</span>
              <small>{state.applied.includes(key) ? 'Task completed' : item.comment ? 'Complete task and comment' : 'Complete task'}</small>
            </button>
            {item.comment && !state.applied.includes(key) && <p className="decision-muted decision-change-note">Comment: {item.comment}</p>}
            {errors[key] && <p className="decision-error" role="alert">{errors[key]}</p>}
          </li>)}</ul>}
          {skipped.length > 0 && <ul className="decision-changes">{skipped.map(({ item, key }) => <li key={key}>
            <button type="button" onClick={() => onOpen(key)}><span>{item.title}</span><small>Skipped · decide now</small></button>
          </li>)}</ul>}
        </section>;
      })}
    </div>
    <div className="decision-review-actions">
      {onNext && <button type="button" onClick={onNext}>Next undecided</button>}
      <button type="button" disabled={!store.canUndoMark(set.id)} onClick={onUndoMark}><Undo2 size={13} aria-hidden="true" />Undo last mark</button>
      <span className="spacer" />
      {undoable.length > 0 && <button type="button" disabled={applying} title="Reopen these tasks. Comments stay."
        onClick={() => void store.undoApplied(set)}>Undo {changes(undoable.length)}</button>}
      <button type="button" disabled={applying || !Object.keys(state.marks).length}
        onClick={() => onReport(decisionReport(set, state))}>Add report to message</button>
      <button type="button" className="decision-primary" disabled={applying || !pending} onClick={() => void store.apply(set)}>
        {applying ? 'Applying…' : pending ? `Apply ${changes(pending)}` : 'No changes to apply'}
      </button>
    </div>
  </>;
}
