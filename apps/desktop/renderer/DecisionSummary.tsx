import { useSyncExternalStore } from 'react';
import { ChevronRight } from 'lucide-react';
import { groupProgress, type DecisionSet } from '@lucidity/shared';
import { decisionAction } from '../src/decisionDeck';
import type { DecisionStore } from '../src/decisionStore';

function progressText({ total, marked, skipped, applied }: ReturnType<typeof groupProgress>) {
  if (!marked && !skipped) return `${total} to decide`;
  return [`${marked} of ${total} marked`, skipped ? `${skipped} skipped` : '', applied ? `${applied} applied` : ''].filter(Boolean).join(' · ');
}

export function DecisionSummary({ set, store, onOpen }: { set: DecisionSet; store: DecisionStore; onOpen: (groupId?: string) => void }) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state } = store.record(set.id);
  const action = decisionAction(set, state);
  return <section className="decision-summary" aria-label={`Decisions: ${set.title}`}>
    <strong className="decision-summary-title">{set.title}</strong>
    <ul>{set.groups.map(group => <li key={group.id}>
      <button type="button" onClick={() => onOpen(group.id)}>
        <span className="decision-summary-group">{group.title}{group.summary && <small>{group.summary}</small>}</span>
        <small>{progressText(groupProgress(group, state))}</small>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </li>)}</ul>
    <button type="button" className="decision-primary" aria-label={`${action}: ${set.title}`} onClick={() => onOpen()}>{action}</button>
  </section>;
}
