import type { AutomationRun } from '@lucidity/shared';

export type SavedProgress = NonNullable<AutomationRun['workflow']>;

export const STEP_STATUS = {
  completed: { label: 'Completed', symbol: 'checkmark.circle', tone: 'green' },
  running: { label: 'In progress', symbol: 'circle.dotted', tone: 'accent' },
  failed: { label: 'Failed', symbol: 'exclamationmark.circle', tone: 'red' },
  uncertain: {
    label: 'Needs checking',
    symbol: 'questionmark.circle',
    tone: 'orange',
  },
} as const;

export function progressNote(workflow: SavedProgress) {
  return [
    workflow.attempts > 1
      ? `Resumed from saved work · Attempt ${workflow.attempts}`
      : null,
    workflow.possibleAdditionalCost
      ? 'Interrupted generation may have added to model usage.'
      : null,
  ]
    .filter(Boolean)
    .join('\n');
}
