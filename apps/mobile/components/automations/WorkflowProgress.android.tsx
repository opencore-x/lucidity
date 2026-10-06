import { View } from 'react-native';
import { Copy, Panel } from './controls';
import {
  progressNote,
  STEP_STATUS,
  type SavedProgress,
} from './workflowProgressShared';

export function WorkflowProgress({ workflow }: { workflow: SavedProgress }) {
  return (
    <Panel>
      <Copy title>Saved progress</Copy>
      {workflow.steps.map((step) => (
        <View key={step.key} style={{ gap: 4 }}>
          <Copy>{step.key}</Copy>
          <Copy muted>
            {STEP_STATUS[step.status].label}
            {step.attempts > 1 ? ` · Attempt ${step.attempts}` : ''}
          </Copy>
          {step.error ? <Copy>{step.error}</Copy> : null}
        </View>
      ))}
      {progressNote(workflow) ? (
        <Copy muted>{progressNote(workflow)}</Copy>
      ) : null}
    </Panel>
  );
}
