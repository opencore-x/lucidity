import { decisionKey, groupProgress, type DecisionGroup } from '@lucidity/shared';
import type { DecisionStore } from '../src/decisionStore';
import { DecisionChoices } from './DecisionChoices';
import { DecisionWarning } from './DecisionDetail';

/** Every item in the group. Nothing arrives ticked and there is no "choose all". */
export function DecisionList({ setId, group, store, onOpen }: {
  setId: string; group: DecisionGroup; store: DecisionStore; onOpen: (index: number) => void;
}) {
  const { state, errors } = store.record(setId);
  const progress = groupProgress(group, state);
  return <div className="decision-scroll">
    <p className="decision-muted">{progress.marked} of {progress.total} marked{progress.skipped ? ` · ${progress.skipped} skipped` : ''} · {progress.left} left</p>
    <ul className="decision-rows">{group.items.map((item, index) => {
      const key = decisionKey(group.id, item.id), mark = state.marks[key];
      const suggested = group.choices.find(choice => choice.id === item.suggested);
      return <li key={item.id}>
        <button type="button" className="decision-row-title" onClick={() => onOpen(index)}>
          <span>{item.title}</span>
          {item.reason && <small>{item.reason}</small>}
          {suggested && <small>Suggested: {suggested.label}</small>}
        </button>
        <DecisionChoices group={group} item={item} mark={mark} disabled={store.locked(setId, key)} className="is-compact"
          onChoose={choice => choice === mark ? store.clear(setId, key) : store.mark(setId, key, choice)} />
        {item.warning && <DecisionWarning text={item.warning} />}
        {state.applied.includes(key) && <small className="decision-applied">Applied</small>}
        {errors[key] && <p className="decision-error" role="alert">{errors[key]}</p>}
      </li>;
    })}</ul>
  </div>;
}
