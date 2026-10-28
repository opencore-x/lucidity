import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { Column, Text, TextButton } from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import type { TaskEvent } from '@lucidity/shared';
import { activityActorLabel, activityChangeLabel, activitySummary } from '@/lib/taskActivity';
import { formatRelativeTime } from '@/utils/helpers';

export function TaskActivityRow({ event }: { event: TaskEvent }) {
  const [expanded, setExpanded] = React.useState(false);
  return (
    <Column verticalArrangement={{ spacedBy: 4 }} modifiers={[fillMaxWidth()]}>
      <Text style={{ fontSize: 14 }}>{activityActorLabel(event)} {activitySummary(event)}</Text>
      <Text style={{ fontSize: 12 }}>{formatRelativeTime(event.createdAt)}</Text>
      {event.changes.length > 1 ? (
        <TextButton onClick={() => setExpanded((value) => !value)}>
          <Text>{expanded ? 'Hide changes' : 'Show changes'}</Text>
        </TextButton>
      ) : null}
      <TextButton onClick={() => openContentReport('task_event', event.id)}><Text>Report activity</Text></TextButton>
      {expanded ? event.changes.map((change) => (
        <Text key={change.field} style={{ fontSize: 14 }}>{activityChangeLabel(change)}</Text>
      )) : null}
    </Column>
  );
}
