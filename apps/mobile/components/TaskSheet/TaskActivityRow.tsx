import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { VStack, Text, Button } from '@expo/ui/swift-ui';
import { deleteDisabled, frame, font, foregroundStyle, buttonStyle } from '@/lib/ui/modifiers';
import type { TaskEvent } from '@lucidity/shared';
import { activityActorLabel, activityChangeLabel, activitySummary } from '@/lib/taskActivity';
import { formatRelativeTime } from '@/utils/helpers';

export function TaskActivityRow({ event }: { event: TaskEvent }) {
  const [expanded, setExpanded] = React.useState(false);
  return (
    <VStack alignment="leading" spacing={4} modifiers={[
      deleteDisabled(true), frame({ maxWidth: Infinity, alignment: 'leading' }),
    ]}>
      <Text modifiers={[font({ size: 14 })]}>
        {activityActorLabel(event)} {activitySummary(event)}
      </Text>
      <Text modifiers={[font({ size: 12 }), foregroundStyle('#8E8E93')]}>
        {formatRelativeTime(event.createdAt)}
      </Text>
      {event.changes.length > 1 ? (
        <Button label={expanded ? 'Hide changes' : 'Show changes'}
          onPress={() => setExpanded((value) => !value)}
          modifiers={[buttonStyle('borderless')]} />
      ) : null}
      <Button label="Report activity" onPress={() => openContentReport('task_event', event.id)} modifiers={[buttonStyle('borderless'), frame({ minHeight: 44 })]} />
      {expanded ? event.changes.map((change) => (
        <Text key={change.field} modifiers={[font({ size: 14 })]}>
          {activityChangeLabel(change)}
        </Text>
      )) : null}
    </VStack>
  );
}
