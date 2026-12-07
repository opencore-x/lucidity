import { Check } from 'lucide-react';
import { DECISION_SKIP, type DecisionGroup, type DecisionItem } from '@lucidity/shared';

/** The group's choices plus Skip. The most cautious comes first and Skip sits before the last. */
export function DecisionChoices({ group, item, mark, disabled, shortcuts = false, className = '', onChoose }: {
  group: DecisionGroup; item: DecisionItem; mark?: string; disabled: boolean; shortcuts?: boolean; className?: string;
  onChoose: (choiceId: string) => void;
}) {
  const skip = { id: DECISION_SKIP, label: 'Skip' };
  const options = [...group.choices.slice(0, -1), skip, group.choices.at(-1)!];
  return <div className={`decision-choices ${className}`} role="group" aria-label={`Choose for ${item.title}`}>
    {options.map(option => {
      const shortcut = option.id === DECISION_SKIP ? 'S' : String(group.choices.findIndex(choice => choice.id === option.id) + 1);
      return <button key={option.id} type="button" className={item.suggested === option.id ? 'is-suggested' : ''}
        aria-pressed={mark === option.id} disabled={disabled} onClick={() => onChoose(option.id)}
        {...(shortcuts ? { 'aria-keyshortcuts': shortcut, title: `${option.label} · ${shortcut}` } : {})}>
        {mark === option.id && <Check size={13} aria-hidden="true" />}<span>{option.label}</span>
      </button>;
    })}
  </div>;
}
