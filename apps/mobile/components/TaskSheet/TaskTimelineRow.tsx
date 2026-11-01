import type { ReactNode } from 'react';
import { HStack, VStack, ZStack, Image, Rectangle, Menu, Button } from '@expo/ui/swift-ui';
import type { TaskEvent } from '@lucidity/shared';
import { accessibilityLabel, background, buttonStyle, contentShape, fixedSize, foregroundStyle, frame, listRowBackground, listRowInsets, listRowSeparator, padding, shapes } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { openContentReport } from '@/lib/reportContent';

function eventIcon(event?: TaskEvent): React.ComponentProps<typeof Image>['systemName'] {
  if (event?.type === 'created') return 'plus';
  if (event?.type === 'deleted') return 'trash';
  if (event?.type === 'restored') return 'arrow.uturn.backward';
  if (event?.type === 'occurrence') return 'repeat';
  if (event?.changes.length !== 1) return 'slider.horizontal.3';
  const change = event.changes[0];
  switch (change.field) {
    case 'status': return change.to === 'completed' ? 'checkmark' : 'circle.lefthalf.filled';
    case 'projectId': return 'folder';
    case 'milestoneId': return 'flag';
    case 'assigneeId': return 'person';
    case 'parentTaskId': return 'arrow.turn.up.left';
    case 'priority': return 'exclamationmark';
    case 'dueDate': return 'calendar';
    case 'reminderAt': case 'recurringReminder': return 'bell';
    case 'recurringFrequency': case 'recurrenceTimeZone': return 'repeat';
    default: return 'pencil';
  }
}

/** Comment cards span the rail; the connector continues between cards and event badges. */
export function TaskTimelineRow({ last, comment, event, children }: {
  last: boolean; comment: boolean; event?: TaskEvent; children: ReactNode;
}) {
  const { colorScheme } = useColorScheme();
  const line = colorScheme === 'dark' ? '#48484A' : '#D1D1D6';
  const surface = colorScheme === 'dark' ? '#2C2C2E' : '#E5E5EA';
  const rowModifiers = [
    fixedSize({ horizontal: false, vertical: true }),
    // The inset-grouped List already supplies the outer page margin.
    // The final card needs clearance above the native section's rounded bottom
    // mask, otherwise that mask cuts through its own border and corners.
    listRowInsets({ top: 0, bottom: last && comment ? 16 : 0, leading: 0, trailing: 0 }),
    listRowSeparator('hidden'), listRowBackground('transparent'),
  ];
  if (comment) return <VStack alignment="leading" spacing={0} modifiers={rowModifiers}>
    {children}
    {!last ? <Rectangle modifiers={[foregroundStyle(line), frame({ width: 1, height: 20 }), padding({ leading: 21.5 })]} /> : null}
  </VStack>;
  return <HStack alignment="top" spacing={10} modifiers={rowModifiers}>
    <ZStack alignment="top" modifiers={[frame({ width: 44, maxHeight: Infinity })]}>
      <Rectangle modifiers={[foregroundStyle(line), last ? frame({ width: 1, height: 26 }) : frame({ width: 1, maxHeight: Infinity })]} />
      <Menu modifiers={[buttonStyle('plain'), padding({ top: 4 }), accessibilityLabel('Activity actions')]} label={
        <Image systemName={eventIcon(event)} size={14} color="#8E8E93" modifiers={[
          frame({ width: 28, height: 28 }), background(surface, shapes.circle()),
          frame({ width: 44, height: 44 }), contentShape(shapes.rectangle()),
        ]} />
      }>
        <Button label="Report activity" systemImage="flag" onPress={() => {
          if (event) openContentReport('task_event', event.id);
        }} />
      </Menu>
    </ZStack>
    <VStack alignment="leading" spacing={4} modifiers={[
      frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ top: 14, bottom: 20 }),
    ]}>
      {children}
    </VStack>
  </HStack>;
}
