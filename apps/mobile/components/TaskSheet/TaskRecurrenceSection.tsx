import * as React from 'react';
import {
  Section,
  Text,
  Button,
  VStack,
  HStack,
  Spacer,
  DatePicker,
  Menu,
  Image,
  Toggle,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  datePickerStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  shapes,
} from '@/lib/ui/modifiers';
import type { Task, UpdateTask } from '@lucidity/shared';
import { useSheetStore } from '@/stores/sheetStore';
import { useTaskOccurrences, useUpdateOccurrence } from '@/hooks/useTaskOccurrences';
import {
  REMINDER_DAYS,
  dateLabel,
  deviceTimeZone,
  localCalendarDate,
  localClockTime,
  reminderClock,
  visibleOccurrences,
} from '@/lib/recurrenceDisplay';
import { TaskOptionRow } from './TaskOptionRow';

type ReminderProps = {
  task: Task;
  readOnly: boolean;
  onUpdate: (data: UpdateTask) => unknown;
};

const reminderOptions = [
  { value: 'off', label: 'None' },
  ...REMINDER_DAYS.map((day) => ({
    value: String(day.value),
    label: day.value === 0 ? 'On due date' : day.label,
  })),
  { value: 'once', label: 'Once' },
];

export function TaskReminderRows({ task, readOnly, onUpdate }: ReminderProps) {
  const rule = task.recurringReminder;
  const once = !rule && !!task.reminderAt;
  const selection = rule ? String(rule.daysBefore) : once ? 'once' : 'off';
  const options = [
    ...reminderOptions,
    ...(rule && !REMINDER_DAYS.some((day) => day.value === rule.daysBefore)
      ? [{ value: selection, label: `${rule.daysBefore} days before` }]
      : []),
  ];

  return (
    <>
      {task.recurringFrequency ? (
        <>
          <TaskOptionRow
            icon="bell"
            label="Reminder"
            value={options.find((option) => option.value === selection)!.label}
            selection={selection}
            options={options}
            readOnly={readOnly}
            onSelect={(value) => {
              if (value === 'once') {
                onUpdate({
                  recurringReminder: null,
                  reminderAt: new Date(Date.now() + 60 * 60 * 1000),
                });
                return;
              }
              onUpdate(
                value === 'off'
                  ? { recurringReminder: null, reminderAt: null }
                  : {
                      recurringReminder: {
                        daysBefore: Number(value),
                        time: rule?.time ?? '09:00',
                      },
                      recurrenceTimeZone: task.recurrenceTimeZone ?? deviceTimeZone(),
                      reminderAt: null,
                    }
              );
            }}
          />
          {rule ? (
            <DatePicker
              title="Time"
              selection={reminderClock(rule.time)}
              displayedComponents={['hourAndMinute']}
              modifiers={[datePickerStyle('compact'), disabled(readOnly)]}
              onDateChange={(date) =>
                onUpdate({
                  recurringReminder: { ...rule, time: localClockTime(date) },
                })
              }
            />
          ) : null}
        </>
      ) : (
        <HStack spacing={8}>
          <Image systemName="bell" size={22} color="#0A84FF" modifiers={[frame({ width: 30 })]} />
          <Text>Reminder</Text>
          <Spacer />
          <Toggle
            isOn={!!task.reminderAt}
            onIsOnChange={(on) =>
              onUpdate({
                reminderAt: on ? new Date(Date.now() + 60 * 60 * 1000) : null,
              })
            }
            modifiers={[labelsHidden(), disabled(readOnly), accessibilityLabel('Reminder')]}
          />
        </HStack>
      )}
      {task.reminderAt ? (
        <DatePicker
          title={task.recurringFrequency ? 'Remind once' : 'Remind at'}
          selection={new Date(task.reminderAt)}
          displayedComponents={['date', 'hourAndMinute']}
          onDateChange={(date) => onUpdate({ reminderAt: date })}
          modifiers={[datePickerStyle('compact'), disabled(readOnly)]}
        />
      ) : null}
    </>
  );
}

export function TaskRecurrenceSection({ task, readOnly }: { task: Task; readOnly: boolean }) {
  const focused = useSheetStore((state) => state.occurrenceFocus);
  const focus = focused?.taskId === task.id ? focused : undefined;
  const [expanded, setExpanded] = React.useState({ upcoming: !!focus, history: !!focus });
  const [editing, setEditing] = React.useState<string | null>(null);
  const query = useTaskOccurrences(task.id, expanded.upcoming || expanded.history);
  const update = useUpdateOccurrence(task.id);
  const fetched = query.data?.pages.flatMap((page) => page.occurrences) ?? [];
  const rows = visibleOccurrences(task, [...(focus ? [focus] : []), ...fetched], true, focus?.id);
  const enabled = !readOnly && !update.isPending;
  const groups = [
    {
      id: 'upcoming',
      title: 'Upcoming',
      icon: 'calendar',
      empty: 'No upcoming dates.',
      rows: rows.filter((row) => row.state === 'pending'),
    },
    {
      id: 'history',
      title: 'History',
      icon: 'clock.arrow.circlepath',
      empty: 'No repeat history yet.',
      rows: rows.filter((row) => row.state !== 'pending'),
    },
  ] as const;

  return (
    <>
      {groups
        .filter(
          (group) => group.id === 'history' || task.recurringFrequency || group.rows.length > 0
        )
        .map((group) => (
          <Section key={group.id}>
            <Button
              modifiers={[buttonStyle('plain')]}
              onPress={() =>
                setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))
              }>
              <HStack
                spacing={8}
                modifiers={[contentShape(shapes.rectangle()), frame({ minHeight: 44 })]}>
                <Image
                  systemName={group.icon}
                  size={22}
                  color="#0A84FF"
                  modifiers={[frame({ width: 30 })]}
                />
                <Text>{group.title}</Text>
                <Spacer />
                <Image
                  systemName={expanded[group.id] ? 'chevron.up' : 'chevron.down'}
                  size={12}
                  color="#8E8E93"
                />
              </HStack>
            </Button>
            {expanded[group.id] ? (
              <>
                {query.isPending ? (
                  <Text>
                    {query.fetchStatus === 'paused' ? 'Connect to load dates.' : 'Loading dates…'}
                  </Text>
                ) : null}
                {query.isError ? (
                  <Button
                    label="Couldn’t load dates. Tap to retry"
                    onPress={() => void query.refetch()}
                  />
                ) : null}
                {query.isSuccess && !query.hasNextPage && group.rows.length === 0 ? (
                  <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                    {group.empty}
                  </Text>
                ) : null}
                {group.rows.map((row) => (
                  <VStack key={row.id} alignment="leading" spacing={8}>
                    <HStack spacing={12} modifiers={[frame({ minHeight: 44 })]}>
                      <VStack alignment="leading" spacing={2}>
                        <Text>{dateLabel(row.dueDate)}</Text>
                        <Text
                          modifiers={[
                            font({ size: 13 }),
                            foregroundStyle({
                              type: 'hierarchical',
                              style: 'secondary',
                            }),
                          ]}>
                          {row.state === 'pending'
                            ? row.id === task.currentOccurrenceId
                              ? 'Next due'
                              : 'Upcoming'
                            : {
                                completed: 'Completed',
                                skipped: 'Skipped',
                                cancelled: 'Cancelled',
                              }[row.state]}
                        </Text>
                      </VStack>
                      <Spacer />
                      {!readOnly && row.state !== 'cancelled' ? (
                        <Menu
                          label={
                            <Image
                              systemName="ellipsis.circle"
                              size={22}
                              modifiers={[
                                frame({ width: 44, height: 44 }),
                                contentShape(shapes.rectangle()),
                              ]}
                            />
                          }
                          modifiers={[
                            disabled(!enabled),
                            accessibilityLabel(`Actions for ${dateLabel(row.dueDate)}`),
                          ]}>
                          {row.state === 'pending' ? (
                            <>
                              <Button
                                label="Complete"
                                systemImage="checkmark"
                                onPress={() =>
                                  update.mutate({
                                    occurrenceId: row.id,
                                    data: { state: 'completed' },
                                  })
                                }
                              />
                              <Button
                                label="Skip"
                                systemImage="forward.end"
                                onPress={() =>
                                  update.mutate({
                                    occurrenceId: row.id,
                                    data: { state: 'skipped' },
                                  })
                                }
                              />
                              <Button
                                label="Change this date"
                                systemImage="calendar"
                                onPress={() => setEditing(row.id)}
                              />
                            </>
                          ) : (
                            <Button
                              label="Mark incomplete"
                              systemImage="arrow.uturn.backward"
                              onPress={() =>
                                update.mutate({
                                  occurrenceId: row.id,
                                  data: { state: 'pending' },
                                })
                              }
                            />
                          )}
                        </Menu>
                      ) : null}
                    </HStack>
                    {editing === row.id && enabled ? (
                      <HStack>
                        <DatePicker
                          title="Due"
                          selection={new Date(`${row.dueDate}T12:00:00`)}
                          displayedComponents={['date']}
                          onDateChange={(date) => {
                            setEditing(null);
                            update.mutate({
                              occurrenceId: row.id,
                              data: { dueDate: localCalendarDate(date) },
                            });
                          }}
                        />
                        <Button
                          label="Cancel"
                          onPress={() => setEditing(null)}
                          modifiers={[buttonStyle('borderless')]}
                        />
                      </HStack>
                    ) : null}
                  </VStack>
                ))}
                {query.hasNextPage ? (
                  <Button
                    label={query.isFetchingNextPage ? 'Loading…' : 'Show more dates'}
                    onPress={() => void query.fetchNextPage()}
                    modifiers={[disabled(query.isFetching)]}
                  />
                ) : null}
              </>
            ) : null}
          </Section>
        ))}
    </>
  );
}
