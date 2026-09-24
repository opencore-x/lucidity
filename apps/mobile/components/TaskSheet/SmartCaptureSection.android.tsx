import {
  Column,
  Row,
  Text,
  TextButton,
  useMaterialColors,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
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
  const colors = useMaterialColors();
  const data = review.data;
  if (!review.visible || !data) return null;
  return (
    <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 8 }}>
      <Text color={colors.onSurface} style={{ fontWeight: '600' }}>
        Smart suggestions
      </Text>
      {data.project ? (
        <Text color={colors.onSurface}>{`Project: ${data.project.name}`}</Text>
      ) : null}
      {data.date ? (
        <Text color={colors.onSurface}>{`Due: ${data.date.label}`}</Text>
      ) : null}
      {data.status === 'applied' ? (
        <>
          <Text color={colors.onSurfaceVariant}>Suggested changes applied</Text>
          <TextButton
            enabled={!review.busy}
            onClick={() => review.decide.mutate('undo')}
          >
            <Text>Undo changes</Text>
          </TextButton>
          <TextButton
            enabled={!review.busy}
            onClick={() => review.decide.mutate('acknowledge')}
          >
            <Text>Done</Text>
          </TextButton>
        </>
      ) : (
        <>
          {data.duplicate ? (
            <TextButton
              enabled={!review.busy}
              onClick={() => review.open.mutate()}
            >
              <Text>{`Possible duplicate: ${data.duplicate.title}`}</Text>
            </TextButton>
          ) : null}
          {data.message ? (
            <Text color={colors.onSurfaceVariant}>{data.message}</Text>
          ) : null}
          <Row>
            {data.status === 'ready' && (data.project || data.date) ? (
              <TextButton
                enabled={!review.busy}
                onClick={() => review.decide.mutate('apply')}
              >
                <Text>Apply suggestions</Text>
              </TextButton>
            ) : null}
            <TextButton
              enabled={!review.busy}
              onClick={() => review.decide.mutate('dismiss')}
            >
              <Text>Dismiss</Text>
            </TextButton>
          </Row>
        </>
      )}
      {review.error ? <Text color={colors.error}>{review.error}</Text> : null}
    </Column>
  );
}
