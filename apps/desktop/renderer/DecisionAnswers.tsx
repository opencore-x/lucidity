import { ChevronRight } from 'lucide-react';
import { answeredCount, decisionAnswer, decisionEntries, decisionSendLabel, type DecisionSet } from '@lucidity/shared';
import type { DecisionStore } from '../src/decisionStore';

/** Every item with its answer, and the one button that closes tasks and sends. */
export function DecisionAnswers({ set, store, blocked, onOpen, onSend }: {
  set: DecisionSet; store: DecisionStore; blocked: boolean; onOpen: (index: number) => void; onSend: () => void;
}) {
  const { state, errors, unsent, sent, changed } = store.record(set.id);
  const busy = store.busy(set.id);
  // Once the answers have gone there is nothing to send until one of them changes.
  const sendable = !sent || changed;
  return <>
    <ul className="decision-scroll decision-rows">{decisionEntries(set).map((entry, index) => {
      const answer = decisionAnswer(entry, state);
      return <li key={entry.key}>
        <button type="button" className="decision-row" title={entry.item.title} onClick={() => onOpen(index)}>
          <span className="decision-row-title">{entry.item.title}</span>
          <span className={`decision-row-answer ${sendable && answer?.closes ? 'is-closing' : ''}`}>{answer?.label ?? 'Not answered'}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        {errors[entry.key] && <p className="decision-error" role="alert">{errors[entry.key]}</p>}
      </li>;
    })}</ul>
    {sendable && <footer className="decision-send">
      {unsent && <p className="decision-error" role="alert">{unsent}</p>}
      {blocked && <p className="decision-muted">The composer can’t send right now. Your answers are kept.</p>}
      <button type="button" className="decision-button is-prominent is-wide" disabled={busy || blocked || !answeredCount(set, state)} onClick={onSend}>
        {busy ? 'Sending…' : decisionSendLabel(set, state)}
      </button>
    </footer>}
  </>;
}
