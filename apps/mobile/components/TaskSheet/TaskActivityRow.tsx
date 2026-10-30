import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { VStack, HStack, Text, Button, Menu, Image } from '@expo/ui/swift-ui';
import { deleteDisabled, frame, font, foregroundStyle, buttonStyle, contentShape, shapes, accessibilityLabel, fixedSize } from '@/lib/ui/modifiers';
import type { TaskEvent } from '@lucidity/shared';
import { activityActorLabel, activityChangeLabel, activitySummary } from '@/lib/taskActivity';
import { formatRelativeTime } from '@/utils/helpers';

export function TaskActivityRow({ event }: { event: TaskEvent }) {
  const [expanded, setExpanded] = React.useState(false);
  return (
    <VStack alignment="leading" spacing={4} modifiers={[
      deleteDisabled(true), frame({ maxWidth: Infinity, alignment: 'leading' }),
    ]}>
      <HStack spacing={8}>
        <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          <Text modifiers={[font({ size: 14 }), fixedSize({ horizontal: false, vertical: true })]}>
            {activityActorLabel(event)} {activitySummary(event)}
          </Text>
          <Text modifiers={[font({ size: 12 }), foregroundStyle('#8E8E93')]}>{formatRelativeTime(event.createdAt)}</Text>
        </VStack>
        <Menu modifiers={[accessibilityLabel('Activity actions')]} label={
          <Image systemName="ellipsis" size={16} color="#8E8E93" modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
        }>
          <Button label="Report activity" systemImage="flag" onPress={() => openContentReport('task_event', event.id)} />
        </Menu>
      </HStack>
      {event.changes.length > 1 ? (
        <Button label={expanded ? 'Hide changes' : 'Show changes'}
          onPress={() => setExpanded((value) => !value)}
          modifiers={[buttonStyle('borderless')]} />
      ) : null}
      {expanded ? event.changes.map((change) => (
        <Text key={change.field} modifiers={[font({ size: 14 })]}>
          {activityChangeLabel(change)}
        </Text>
      )) : null}
    </VStack>
  );
}
