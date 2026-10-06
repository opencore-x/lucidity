import { Section, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, textSelection } from '@/lib/ui/modifiers';
import { ListRow, useNativePalette } from './nativeRows';
import {
  progressNote,
  STEP_STATUS,
  type SavedProgress,
} from './workflowProgressShared';

export function WorkflowProgress({ workflow }: { workflow: SavedProgress }) {
  const palette = useNativePalette();
  return (
    <Section
      title="Saved progress"
      footer={
        progressNote(workflow) ? (
          <Text modifiers={[font({ size: 13 })]}>{progressNote(workflow)}</Text>
        ) : undefined
      }
      modifiers={[font({ size: 17 })]}
    >
      {workflow.steps.map((step) => {
        const look = STEP_STATUS[step.status];
        return (
          <ListRow
            wrap
            key={step.key}
            symbol={look.symbol}
            symbolColor={palette.tone(look.tone)}
            title={step.key}
            subtitle={`${look.label}${step.attempts > 1 ? ` · Attempt ${step.attempts}` : ''}`}
          />
        );
      })}
      {workflow.steps
        .filter((step) => step.error)
        .map((step) => (
          <Text
            key={`${step.key}-error`}
            modifiers={[
              font({ size: 15 }),
              foregroundStyle('secondary'),
              textSelection(true),
            ]}
          >
            {step.key}: {step.error}
          </Text>
        ))}
    </Section>
  );
}
