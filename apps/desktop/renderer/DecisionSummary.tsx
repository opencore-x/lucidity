import { useSyncExternalStore } from 'react';
import { decisionEntries, type DecisionSet } from '@lucidity/shared';
import { decisionAction, decisionStatus } from '../src/decisionDeck';
import type { DecisionStore } from '../src/decisionStore';

/** One block per set in the reply. It is also the way back into a closed card. */
export function DecisionSummary({ set, store, onOpen }: { set: DecisionSet; store: DecisionStore; onOpen: () => void }) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state, errors, undoable, sent } = store.record(set.id);
  const entries = decisionEntries(set);
  const { line, reopen } = decisionStatus(sent, undoable.length);
  const action = decisionAction(set, state, sent);
  return <section className="decision-summary" aria-label={`Questions: ${set.title}`}>
    <strong className="decision-summary-title">{entries.length} {entries.length === 1 ? 'question' : 'questions'} for you</strong>
    <p className="decision-muted" role="status">{line}</p>
    <button type="button" className="decision-button is-prominent is-wide" aria-label={`${action}: ${set.title}`} onClick={onOpen}>{action}</button>
    {reopen && <button type="button" className="decision-button is-wide" disabled={store.busy(set.id)} title="Comments stay on the tasks."
      onClick={() => void store.reopen(set)}>{reopen}</button>}
    {entries.filter(entry => undoable.includes(entry.key) && errors[entry.key]).map(entry =>
      <p key={entry.key} className="decision-error" role="alert">{entry.item.title}: {errors[entry.key]}</p>)}
  </section>;
}
