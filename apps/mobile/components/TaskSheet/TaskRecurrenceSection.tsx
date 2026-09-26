import { useSheetStore } from '@/stores/sheetStore';
import * as React from 'react';
import { Section, Text, Button, VStack, HStack, Spacer, DatePicker, Menu, Picker } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, font, foregroundStyle, pickerStyle, tag } from '@/lib/ui/modifiers';
import type { Task, UpdateTask } from '@lucidity/shared';
import { useTaskOccurrences, useUpdateOccurrence } from '@/hooks/useTaskOccurrences';
import { REMINDER_DAYS, dateLabel, deviceTimeZone, localCalendarDate, localClockTime, reminderClock, visibleOccurrences } from '@/lib/recurrenceDisplay';

export function TaskRecurrenceSection({ task, readOnly, onUpdate }: {
  task: Task; readOnly: boolean; onUpdate: (data: UpdateTask) => unknown;
}) {
  const [history, setHistory] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const query = useTaskOccurrences(task.id, true);
  const update = useUpdateOccurrence(task.id);
  const focused = useSheetStore((state) => state.occurrenceFocus);
  const focus = focused?.taskId === task.id ? focused : undefined;
  const rule = task.recurringReminder;
  const fetched = query.data?.pages.flatMap((page) => page.occurrences) ?? [];
  const rows = visibleOccurrences(task, [...(focus ? [focus] : []), ...fetched], history, focus?.id);
  const enabled = !readOnly && !update.isPending;
  return (
    <Section title={task.recurringFrequency ? 'Repeating task' : 'Past occurrences'}>
      {task.recurringFrequency ? <>
        <Text modifiers={[font({ size: 13 }), foregroundStyle('#8E8E93')]}>Schedule changes apply to this and future occurrences.</Text>
        <Picker label="Repeating reminder" selection={rule ? String(rule.daysBefore) : 'off'}
          modifiers={[pickerStyle('menu'), disabled(readOnly)]}
          onSelectionChange={(value) => {
            const days = String(value);
            onUpdate(days === 'off' ? { recurringReminder: null } : {
              recurringReminder: { daysBefore: Number(days), time: rule?.time ?? '22:00' },
              ...(!rule ? { recurrenceTimeZone: deviceTimeZone(), reminderAt: null } : {}),
            });
          }}>
          <Text modifiers={[tag('off')]}>Off</Text>
          {REMINDER_DAYS.map((day) => <Text key={day.value} modifiers={[tag(String(day.value))]}>{day.label}</Text>)}
          {rule && !REMINDER_DAYS.some((day) => day.value === rule.daysBefore) ? <Text modifiers={[tag(String(rule.daysBefore))]}>{`${rule.daysBefore} days before`}</Text> : null}
        </Picker>
        {rule ? <>
          <DatePicker title="Reminder time" selection={reminderClock(rule.time)} displayedComponents={['hourAndMinute']}
            modifiers={[disabled(readOnly)]} onDateChange={(date) => onUpdate({ recurringReminder: { ...rule, time: localClockTime(date) } })} />
          <Text modifiers={[font({ size: 13 })]}>{`Time zone: ${task.recurrenceTimeZone ?? 'UTC'}`}</Text>
          {!readOnly && task.recurrenceTimeZone !== deviceTimeZone() ? <Button label={`Use ${deviceTimeZone()}`}
            onPress={() => onUpdate({ recurrenceTimeZone: deviceTimeZone() })} /> : null}
        </> : null}
        {!readOnly ? <Button label="Stop repeating" onPress={() => onUpdate({ recurringFrequency: null })} /> : null}
      </> : null}
      {query.isPending ? <Text>{query.fetchStatus === 'paused' ? 'Connect to load occurrences.' : 'Loading occurrences…'}</Text> : null}
      {query.isError ? <Button label="Retry loading occurrences" onPress={() => void query.refetch()} /> : null}
      {rows.map((row) => <VStack key={row.id} alignment="leading" spacing={6}>
        <HStack spacing={12}>
          <Text>{`${dateLabel(row.dueDate)} · ${row.state}`}</Text>
          <Spacer />
          {enabled && row.state !== 'cancelled' ? <Menu label="Actions">
            {row.state === 'pending' ? <>
              <Button label="Complete this occurrence" onPress={() => update.mutate({ occurrenceId: row.id, data: { state: 'completed' } })} />
              <Button label="Skip this occurrence" onPress={() => update.mutate({ occurrenceId: row.id, data: { state: 'skipped' } })} />
              <Button label="Change only this date" onPress={() => setEditing(row.id)} />
            </> : <Button label="Undo this occurrence" onPress={() => update.mutate({ occurrenceId: row.id, data: { state: 'pending' } })} />}
          </Menu> : null}
        </HStack>
        {editing === row.id && enabled ? <DatePicker selection={new Date(`${row.dueDate}T12:00:00`)} displayedComponents={['date']}
          onDateChange={(date) => { setEditing(null); update.mutate({ occurrenceId: row.id, data: { dueDate: localCalendarDate(date) } }); }} /> : null}
      </VStack>)}
      <Button label={history ? 'Hide occurrences' : 'Show occurrences and history'} modifiers={[buttonStyle('borderless')]} onPress={() => setHistory(!history)} />
      {history && query.hasNextPage ? <Button label="Load older occurrences" onPress={() => void query.fetchNextPage()} modifiers={[disabled(query.isFetching)]} /> : null}
    </Section>
  );
}
