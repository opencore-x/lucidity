import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { Column, Row, Text, TextButton, DropdownMenu, DropdownMenuItem, IconButton, Icon } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, weight } from '@expo/ui/jetpack-compose/modifiers';
import { Ellipsis } from './taskSheetIcons.android';
import type { TaskEvent } from '@lucidity/shared';
import { activityActorLabel, activityChangeLabel, activitySummary } from '@/lib/taskActivity';
import { formatRelativeTime } from '@/utils/helpers';

export function TaskActivityRow({ event }: { event: TaskEvent }) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  return (
    <Column verticalArrangement={{ spacedBy: 4 }} modifiers={[fillMaxWidth()]}>
      <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
        <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 4 }}>
          <Text style={{ fontSize: 14 }}>{activityActorLabel(event)} {activitySummary(event)}</Text>
          <Text style={{ fontSize: 12 }}>{formatRelativeTime(event.createdAt)}</Text>
        </Column>
        <DropdownMenu expanded={menuOpen} onDismissRequest={() => setMenuOpen(false)}>
          <DropdownMenu.Trigger>
            <IconButton onClick={() => setMenuOpen(true)}><Icon source={Ellipsis} contentDescription="Activity actions" /></IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Items>
            <DropdownMenuItem onClick={() => { setMenuOpen(false); openContentReport('task_event', event.id); }}>
              <DropdownMenuItem.Text><Text>Report activity</Text></DropdownMenuItem.Text>
            </DropdownMenuItem>
          </DropdownMenu.Items>
        </DropdownMenu>
      </Row>
      {event.changes.length > 1 ? (
        <TextButton onClick={() => setExpanded((value) => !value)}>
          <Text>{expanded ? 'Hide changes' : 'Show changes'}</Text>
        </TextButton>
      ) : null}
      {expanded ? event.changes.map((change) => (
        <Text key={change.field} style={{ fontSize: 14 }}>{activityChangeLabel(change)}</Text>
      )) : null}
    </Column>
  );
}
