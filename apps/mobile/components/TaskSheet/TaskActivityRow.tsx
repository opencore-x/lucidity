import * as React from 'react';
import { VStack, Text, Button } from '@expo/ui/swift-ui';
import { deleteDisabled, frame, font, foregroundStyle, buttonStyle, fixedSize } from '@/lib/ui/modifiers';
import type { TaskEvent } from '@lucidity/shared';
import { activityActorParts, activityChangeLabel, activitySummary } from '@/lib/taskActivity';
import { useColorScheme } from '@/hooks/useColorScheme';
import { formatRelativeTime } from '@/utils/helpers';

export function TaskActivityRow({ event }: { event: TaskEvent }) {
  const { colorScheme } = useColorScheme();
  const secondary = colorScheme === 'dark' ? '#8E8E93' : '#636366';
  const actor = activityActorParts(event);
  const [expanded, setExpanded] = React.useState(false);
  const multiple = event.changes.length > 1;
  // Show small batches in place. Long updates remain expandable without hiding their fields.
  const changes = expanded ? event.changes : event.changes.slice(0, 3);
  return (
    <VStack alignment="leading" spacing={6} modifiers={[
      deleteDisabled(true), frame({ maxWidth: Infinity, alignment: 'leading' }),
    ]}>
      <Text modifiers={[font({ size: 14 }), foregroundStyle(secondary), fixedSize({ horizontal: false, vertical: true })]}>
        <Text modifiers={[font({ size: 14, weight: 'medium' }), foregroundStyle(colorScheme === 'dark' ? '#F2F2F7' : '#1C1C1E')]}>{actor.name}</Text>
        {actor.attribution ? <Text modifiers={[font({ size: 12, weight: 'regular' }), foregroundStyle(secondary)]}>{actor.attribution}</Text> : null}
        {` ${activitySummary(event)} · ${formatRelativeTime(event.createdAt)}`}
      </Text>
      {multiple ? changes.map((change) => (
        <Text key={change.field} modifiers={[font({ size: 13 }), foregroundStyle(secondary), fixedSize({ horizontal: false, vertical: true })]}>
          {activityChangeLabel(change)}
        </Text>
      )) : null}
      {event.changes.length > 3 ? <Button
        label={expanded ? 'Show fewer changes' : `Show all ${event.changes.length} changes`}
        onPress={() => setExpanded(value => !value)} modifiers={[buttonStyle('borderless'), frame({ minHeight: 44 })]}
      /> : null}
    </VStack>
  );
}
