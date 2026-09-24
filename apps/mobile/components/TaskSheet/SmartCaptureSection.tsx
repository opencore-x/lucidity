import { Section, Text, Button, HStack } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, foregroundStyle } from '@/lib/ui/modifiers';
import type { Task } from '@lucidity/shared';
import { useSmartCapture } from '@/hooks/useSmartCapture';

export function SmartCaptureSection({
  task,
  onUpdated,
  onOpen,
}: {
  task: Task;
  onUpdated: (task: Task) => void;
  onOpen: (task: Task) => void;
}) {
  const review = useSmartCapture(task, onUpdated, onOpen);
  const data = review.data;
  if (!review.visible || !data) return null;
  return (
    <Section title="Smart suggestions">
      {data.project ? <Text>{`Project: ${data.project.name}`}</Text> : null}
      {data.date ? <Text>{`Due: ${data.date.label}`}</Text> : null}
      {data.status === 'applied' ? (
        <>
          <Text>Suggested changes applied</Text>
          <Button
            modifiers={[buttonStyle('borderless'), disabled(review.busy)]}
            onPress={() => review.decide.mutate('undo')}
          >
            <Text>Undo changes</Text>
          </Button>
          <Button
            modifiers={[buttonStyle('borderless'), disabled(review.busy)]}
            onPress={() => review.decide.mutate('acknowledge')}
          >
            <Text>Done</Text>
          </Button>
        </>
      ) : (
        <>
          {data.duplicate ? (
            <Button
              modifiers={[buttonStyle('borderless'), disabled(review.busy)]}
              onPress={() => review.open.mutate()}
            >
              <Text>{`Possible duplicate: ${data.duplicate.title}`}</Text>
            </Button>
          ) : null}
          {data.message ? <Text>{data.message}</Text> : null}
          <HStack>
            {data.status === 'ready' && (data.project || data.date) ? (
              <Button
                modifiers={[buttonStyle('borderless'), disabled(review.busy)]}
                onPress={() => review.decide.mutate('apply')}
              >
                <Text>Apply suggestions</Text>
              </Button>
            ) : null}
            <Button
              modifiers={[buttonStyle('borderless'), disabled(review.busy)]}
              onPress={() => review.decide.mutate('dismiss')}
            >
              <Text>Dismiss</Text>
            </Button>
          </HStack>
        </>
      )}
      {review.error ? (
        <Text modifiers={[foregroundStyle('#FF3B30')]}>{review.error}</Text>
      ) : null}
    </Section>
  );
}
