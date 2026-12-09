import { Check } from 'lucide-react';
import { DECISION_SKIP, type DecisionEntry } from '@lucidity/shared';

/** The group's choices and Skip as equal buttons. Three choices take a row, with Skip below. */
export function DecisionChoices({ entry: { group, item }, mark, disabled, className = '', onChoose }: {
  entry: DecisionEntry; mark?: string; disabled: boolean; className?: string; onChoose: (choiceId: string) => void;
}) {
  const skip = { id: DECISION_SKIP, label: 'Skip' };
  const three = group.choices.length === 3;
  const options = three ? [...group.choices, skip] : [...group.choices.slice(0, -1), skip, group.choices.at(-1)!];
  return <div className={`decision-choices ${three ? 'is-three' : ''} ${className}`} role="group" aria-label={`Choose for ${item.title}`}>
    {options.map(option => {
      const chosen = mark === option.id;
      const suggested = !mark && item.suggested === option.id;
      const shortcut = option.id === DECISION_SKIP ? 'S' : String(group.choices.findIndex(choice => choice.id === option.id) + 1);
      return <button key={option.id} type="button" className={`decision-button ${chosen || suggested ? 'is-prominent' : ''}`}
        aria-pressed={chosen} aria-description={suggested ? 'Suggested' : undefined} aria-keyshortcuts={shortcut}
        title={`${option.label} · ${shortcut}`} disabled={disabled} onClick={() => onChoose(option.id)}>
        {chosen && <Check size={14} aria-hidden="true" />}<span>{option.label}</span>
      </button>;
    })}
  </div>;
}
