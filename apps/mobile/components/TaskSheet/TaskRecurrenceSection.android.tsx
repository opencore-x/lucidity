import { dateForPicker, localDateFromPicker } from '@/lib/taskSheet';
import {
  taskReminderOptions,
  taskReminderSelection,
  taskReminderUpdate,
} from '@/lib/taskReminder';
import { useSheetStore } from '@/stores/sheetStore';
import * as React from 'react';
import {
  Column,
  Row,
  Text,
  TextButton,
  DropdownMenu,
  DropdownMenuItem,
  DatePickerDialog,
  TimePickerDialog,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import type { Task, UpdateTask } from '@lucidity/shared';
import {
  useTaskOccurrences,
  useUpdateOccurrence,
} from '@/hooks/useTaskOccurrences';
import {
  dateLabel,
  localCalendarDate,
  localClockTime,
  reminderClock,
  visibleOccurrences,
} from '@/lib/recurrenceDisplay';

export function TaskRecurrenceSection({
  task,
  readOnly,
}: {
  task: Task;
  readOnly: boolean;
}) {
  const [history, setHistory] = React.useState(false);
  const [menu, setMenu] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const query = useTaskOccurrences(task.id, true);
  const update = useUpdateOccurrence(task.id);
  const focused = useSheetStore((state) => state.occurrenceFocus);
  const focus = focused?.taskId === task.id ? focused : undefined;
  const fetched = query.data?.pages.flatMap((page) => page.occurrences) ?? [];
  const rows = visibleOccurrences(
    task,
    [...(focus ? [focus] : []), ...fetched],
    history,
    focus?.id,
  );
  const enabled = !readOnly && !update.isPending;
  const menuItem = (label: string, action: () => void) => (
    <DropdownMenuItem
      key={label}
      onClick={() => {
        setMenu(null);
        action();
      }}
    >
      <DropdownMenuItem.Text>
        <Text>{label}</Text>
      </DropdownMenuItem.Text>
    </DropdownMenuItem>
  );
  const edited = rows.find((row) => row.id === editing);
  return (
    <Column
      verticalArrangement={{ spacedBy: 8 }}
      modifiers={[fillMaxWidth(), padding(0, 12, 0, 12)]}
    >
      <Text style={{ fontWeight: '600' }}>
        {task.recurringFrequency ? 'Repeating task' : 'Past occurrences'}
      </Text>
      {query.isPending ? (
        <Text>
          {query.fetchStatus === 'paused'
            ? 'Connect to load occurrences.'
            : 'Loading occurrences…'}
        </Text>
      ) : null}
      {query.isError ? (
        <TextButton onClick={() => void query.refetch()}>
          <Text>Retry loading occurrences</Text>
        </TextButton>
      ) : null}
      {rows.map((row) => (
        <Row
          key={row.id}
          verticalAlignment="center"
          horizontalArrangement={{ spacedBy: 8 }}
        >
          <Text>{`${dateLabel(row.dueDate)} · ${row.state}`}</Text>
          {enabled && row.state !== 'cancelled' ? (
            <DropdownMenu
              expanded={menu === row.id}
              onDismissRequest={() => setMenu(null)}
            >
              <DropdownMenu.Trigger>
                <TextButton onClick={() => setMenu(row.id)}>
                  <Text>Actions</Text>
                </TextButton>
              </DropdownMenu.Trigger>
              <DropdownMenu.Items>
                {row.state === 'pending' ? (
                  <>
                    {menuItem('Complete this occurrence', () =>
                      update.mutate({
                        occurrenceId: row.id,
                        data: { state: 'completed' },
                      }),
                    )}
                    {menuItem('Skip this occurrence', () =>
                      update.mutate({
                        occurrenceId: row.id,
                        data: { state: 'skipped' },
                      }),
                    )}
                    {menuItem('Change only this date', () =>
                      setEditing(row.id),
                    )}
                  </>
                ) : (
                  menuItem('Undo this occurrence', () =>
                    update.mutate({
                      occurrenceId: row.id,
                      data: { state: 'pending' },
                    }),
                  )
                )}
              </DropdownMenu.Items>
            </DropdownMenu>
          ) : null}
        </Row>
      ))}
      <TextButton onClick={() => setHistory(!history)}>
        <Text>
          {history ? 'Hide occurrences' : 'Show occurrences and history'}
        </Text>
      </TextButton>
      {history && query.hasNextPage ? (
        <TextButton
          enabled={!query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          <Text>Load older occurrences</Text>
        </TextButton>
      ) : null}
      {edited ? (
        <DatePickerDialog
          initialDate={`${edited.dueDate}T00:00:00.000Z`}
          onDismissRequest={() => setEditing(null)}
          onDateSelected={(date) => {
            setEditing(null);
            update.mutate({
              occurrenceId: edited.id,
              data: {
                dueDate: localCalendarDate(
                  new Date(
                    date.getUTCFullYear(),
                    date.getUTCMonth(),
                    date.getUTCDate(),
                  ),
                ),
              },
            });
          }}
        />
      ) : null}
    </Column>
  );
}

export function TaskReminderRows({
  task,
  readOnly,
  onUpdate,
}: {
  task: Task;
  readOnly: boolean;
  onUpdate: (data: UpdateTask) => unknown;
}) {
  const [menu, setMenu] = React.useState(false);
  const [picker, setPicker] = React.useState<
    'date' | 'time' | 'repeat-time' | null
  >(null);
  const selection = taskReminderSelection(task);
  const options = task.recurringFrequency
    ? taskReminderOptions(task)
    : [
        { value: 'off', label: 'None' },
        { value: 'once', label: 'Once' },
      ];
  const rule = task.recurringReminder;
  const save = (data: UpdateTask) => {
    if (!readOnly) onUpdate(data);
  };
  return (
    <Column modifiers={[fillMaxWidth(), padding(16, 0, 16, 8)]}>
      <DropdownMenu
        expanded={menu && !readOnly}
        onDismissRequest={() => setMenu(false)}
      >
        <DropdownMenu.Trigger>
          <TextButton enabled={!readOnly} onClick={() => setMenu(true)}>
            <Text>{`Reminder · ${options.find((option) => option.value === selection)?.label ?? 'None'}`}</Text>
          </TextButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              onClick={() => {
                setMenu(false);
                save(taskReminderUpdate(task, option.value));
              }}
            >
              <DropdownMenuItem.Text>
                <Text>{option.label}</Text>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
      {rule ? (
        <>
          <TextButton
            enabled={!readOnly}
            onClick={() => setPicker('repeat-time')}
          >
            <Text>{`Reminder time · ${rule.time}`}</Text>
          </TextButton>
          <Text>{`Time zone: ${task.recurrenceTimeZone ?? 'UTC'}`}</Text>
        </>
      ) : null}
      {task.reminderAt ? (
        <>
          <TextButton enabled={!readOnly} onClick={() => setPicker('date')}>
            <Text>{`Remind ${task.recurringFrequency ? 'once' : 'at'} · ${new Date(task.reminderAt).toLocaleDateString()}`}</Text>
          </TextButton>
          <TextButton enabled={!readOnly} onClick={() => setPicker('time')}>
            <Text>{`Time · ${new Date(task.reminderAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</Text>
          </TextButton>
        </>
      ) : null}
      {!readOnly && picker === 'date' && task.reminderAt ? (
        <DatePickerDialog
          initialDate={dateForPicker(task.reminderAt)}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(date) => {
            setPicker(null);
            save({ reminderAt: localDateFromPicker(date, task.reminderAt) });
          }}
        />
      ) : null}
      {!readOnly && picker === 'time' && task.reminderAt ? (
        <TimePickerDialog
          initialDate={new Date(task.reminderAt).toISOString()}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(date) => {
            const next = new Date(task.reminderAt!);
            next.setHours(date.getHours(), date.getMinutes(), 0, 0);
            setPicker(null);
            save({ reminderAt: next });
          }}
        />
      ) : null}
      {!readOnly && picker === 'repeat-time' && rule ? (
        <TimePickerDialog
          initialDate={reminderClock(rule.time).toISOString()}
          onDismissRequest={() => setPicker(null)}
          onDateSelected={(date) => {
            setPicker(null);
            save({
              recurringReminder: { ...rule, time: localClockTime(date) },
            });
          }}
        />
      ) : null}
    </Column>
  );
}
