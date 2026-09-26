import { useSheetStore } from '@/stores/sheetStore';
import * as React from 'react';
import { Column, Row, Text, TextButton, DropdownMenu, DropdownMenuItem, DatePickerDialog, TimePickerDialog } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import type { Task, UpdateTask } from '@lucidity/shared';
import { useTaskOccurrences, useUpdateOccurrence } from '@/hooks/useTaskOccurrences';
import { REMINDER_DAYS, dateLabel, deviceTimeZone, localCalendarDate, localClockTime, reminderClock, visibleOccurrences } from '@/lib/recurrenceDisplay';

export function TaskRecurrenceSection({ task, readOnly, onUpdate }: {
  task: Task; readOnly: boolean; onUpdate: (data: UpdateTask) => unknown;
}) {
  const [history, setHistory] = React.useState(false);
  const [menu, setMenu] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const query = useTaskOccurrences(task.id, true);
  const update = useUpdateOccurrence(task.id);
  const focused = useSheetStore((state) => state.occurrenceFocus);
  const focus = focused?.taskId === task.id ? focused : undefined;
  const rule = task.recurringReminder;
  const fetched = query.data?.pages.flatMap((page) => page.occurrences) ?? [];
  const rows = visibleOccurrences(task, [...(focus ? [focus] : []), ...fetched], history, focus?.id);
  const enabled = !readOnly && !update.isPending;
  const menuItem = (label: string, action: () => void) => <DropdownMenuItem key={label} onClick={() => { setMenu(null); action(); }}><DropdownMenuItem.Text><Text>{label}</Text></DropdownMenuItem.Text></DropdownMenuItem>;
  const edited = rows.find((row) => row.id === editing);
  return <Column verticalArrangement={{ spacedBy: 8 }} modifiers={[fillMaxWidth(), padding(0, 12, 0, 12)]}>
    <Text style={{ fontWeight: '600' }}>{task.recurringFrequency ? 'Repeating task' : 'Past occurrences'}</Text>
    {task.recurringFrequency ? <>
      <Text style={{ fontSize: 13 }}>Schedule changes apply to this and future occurrences.</Text>
      <DropdownMenu expanded={menu === 'reminder'} onDismissRequest={() => setMenu(null)}>
        <DropdownMenu.Trigger><TextButton enabled={!readOnly} onClick={() => setMenu('reminder')}><Text>{`Repeating reminder · ${rule ? (REMINDER_DAYS.find((day) => day.value === rule.daysBefore)?.label ?? `${rule.daysBefore} days before`) : 'Off'}`}</Text></TextButton></DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {menuItem('Off', () => onUpdate({ recurringReminder: null }))}
          {REMINDER_DAYS.map((day) => menuItem(day.label, () => onUpdate({
            recurringReminder: { daysBefore: day.value, time: rule?.time ?? '22:00' },
            ...(!rule ? { recurrenceTimeZone: deviceTimeZone(), reminderAt: null } : {}),
          })))}
        </DropdownMenu.Items>
      </DropdownMenu>
      {rule ? <>
        <TextButton enabled={!readOnly} onClick={() => setEditing('time')}><Text>{`Reminder time · ${rule.time}`}</Text></TextButton>
        <Text style={{ fontSize: 13 }}>{`Time zone: ${task.recurrenceTimeZone ?? 'UTC'}`}</Text>
        {!readOnly && task.recurrenceTimeZone !== deviceTimeZone() ? <TextButton onClick={() => onUpdate({ recurrenceTimeZone: deviceTimeZone() })}><Text>{`Use ${deviceTimeZone()}`}</Text></TextButton> : null}
      </> : null}
      {!readOnly ? <TextButton onClick={() => onUpdate({ recurringFrequency: null })}><Text>Stop repeating</Text></TextButton> : null}
    </> : null}
    {query.isPending ? <Text>{query.fetchStatus === 'paused' ? 'Connect to load occurrences.' : 'Loading occurrences…'}</Text> : null}
    {query.isError ? <TextButton onClick={() => void query.refetch()}><Text>Retry loading occurrences</Text></TextButton> : null}
    {rows.map((row) => <Row key={row.id} verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}>
      <Text>{`${dateLabel(row.dueDate)} · ${row.state}`}</Text>
      {enabled && row.state !== 'cancelled' ? <DropdownMenu expanded={menu === row.id} onDismissRequest={() => setMenu(null)}>
        <DropdownMenu.Trigger><TextButton onClick={() => setMenu(row.id)}><Text>Actions</Text></TextButton></DropdownMenu.Trigger>
        <DropdownMenu.Items>{row.state === 'pending' ? <>
          {menuItem('Complete this occurrence', () => update.mutate({ occurrenceId: row.id, data: { state: 'completed' } }))}
          {menuItem('Skip this occurrence', () => update.mutate({ occurrenceId: row.id, data: { state: 'skipped' } }))}
          {menuItem('Change only this date', () => setEditing(row.id))}
        </> : menuItem('Undo this occurrence', () => update.mutate({ occurrenceId: row.id, data: { state: 'pending' } }))}</DropdownMenu.Items>
      </DropdownMenu> : null}
    </Row>)}
    <TextButton onClick={() => setHistory(!history)}><Text>{history ? 'Hide occurrences' : 'Show occurrences and history'}</Text></TextButton>
    {history && query.hasNextPage ? <TextButton enabled={!query.isFetching} onClick={() => void query.fetchNextPage()}><Text>Load older occurrences</Text></TextButton> : null}
    {editing === 'time' && rule ? <TimePickerDialog initialDate={reminderClock(rule.time).toISOString()} onDismissRequest={() => setEditing(null)} onDateSelected={(date) => { setEditing(null); onUpdate({ recurringReminder: { ...rule, time: localClockTime(date) } }); }} /> : null}
    {edited ? <DatePickerDialog initialDate={`${edited.dueDate}T00:00:00.000Z`} onDismissRequest={() => setEditing(null)} onDateSelected={(date) => {
      setEditing(null); update.mutate({ occurrenceId: edited.id, data: { dueDate: localCalendarDate(new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())) } });
    }} /> : null}
  </Column>;
}
