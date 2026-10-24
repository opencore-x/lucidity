import { useState } from 'react';
import { Stack } from 'expo-router';
import {
  DatePicker,
  Host,
  List,
  Picker,
  Section,
  Text,
} from '@expo/ui/swift-ui';
import {
  disabled,
  font,
  listStyle,
  pickerStyle,
  tag,
  scrollDismissesKeyboard,
} from '@/lib/ui/modifiers';
import {
  ActionRow,
  FormField,
  useNativePalette,
} from '@/components/automations/nativeRows';
import {
  dateLabel,
  deviceTimeZone,
  localCalendarDate,
  localClockTime,
  reminderClock,
} from '@/lib/recurrenceDisplay';
import {
  followupConditionKey,
  followupSourceId,
  followupStateLabel,
} from '@/lib/followupView';
import { useFollowup } from './use-followup';

export default function FollowupScreen() {
  const state = useFollowup(),
    palette = useNativePalette();
  const [picker, setPicker] = useState<'date' | 'time' | null>(null),
    [selected, setSelected] = useState(new Date());
  const { data, draft } = state;
  const people = [
    ...new Map(
      data?.references.map((item) => [item.userId, item]) ?? [],
    ).values(),
  ].filter((item) => item.userId !== data?.followup.invokerId);
  const chooseDate = (kind: 'date' | 'time') => {
    setSelected(
      kind === 'time'
        ? reminderClock(draft?.localTime || '09:00')
        : draft?.localDate
          ? new Date(`${draft.localDate}T12:00:00`)
          : new Date(),
    );
    setPicker(kind);
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Private follow-up' }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            font({ size: 17 }),
            scrollDismissesKeyboard('interactively'),
          ]}
        >
          <Section
            title={data ? followupStateLabel[data.followup.state] : undefined}
          >
            <Text>
              {state.loading
                ? 'Loading reminder…'
                : (data?.followup.detail ?? 'Reminder unavailable.')}
            </Text>
            {state.error ? <Text>{state.error}</Text> : null}
            <ActionRow
              label="Refresh"
              onPress={state.refresh}
              disabled={state.saving}
            />
            {data?.followup.source ? (
              <ActionRow
                label="Open source"
                onPress={() => void state.openSource()}
              />
            ) : null}
          </Section>
          {state.stale ? (
            <Section>
              <Text>
                This reminder changed on another device. Your edits are kept.
                Reload the saved version before editing again.
              </Text>
              <ActionRow
                label="Discard edits and reload"
                onPress={state.discard}
              />
            </Section>
          ) : null}
          {state.editable && draft ? (
            <>
              <Section title="Private reminder">
                <Picker
                  label="Type"
                  selection={draft.kind}
                  onSelectionChange={(kind: 'reminder' | 'draft') =>
                    state.change({ kind })
                  }
                  modifiers={[pickerStyle('menu'), disabled(state.saving)]}
                >
                  <Text modifiers={[tag('reminder')]}>Personal reminder</Text>
                  <Text modifiers={[tag('draft')]}>Draft to review</Text>
                </Picker>
                <FormField
                  key={`${state.key}:${draft.kind}`}
                  initial={draft.text ?? ''}
                  onChangeText={(text) => state.change({ text })}
                  multiline
                  placeholder={
                    draft.kind === 'draft'
                      ? 'Write a follow-up draft'
                      : 'What should you remember?'
                  }
                  modifiers={[disabled(state.saving)]}
                />
                <Text>
                  Only you can see these details. Nothing is sent to the
                  conversation automatically.
                </Text>
                {draft.kind === 'draft' ? (
                  <ActionRow
                    label="Copy draft"
                    onPress={() => void state.copyDraft()}
                    disabled={!draft.text || state.saving}
                  />
                ) : null}
              </Section>
              <Section title="Source">
                <Picker
                  label="Message or comment"
                  selection={draft.source ? followupSourceId(draft.source) : ''}
                  onSelectionChange={state.selectSource}
                  modifiers={[pickerStyle('menu'), disabled(state.saving)]}
                >
                  <Text modifiers={[tag('')]}>Choose source</Text>
                  {data?.references.map((item) => (
                    <Text
                      key={followupSourceId(item.source)}
                      modifiers={[tag(followupSourceId(item.source))]}
                    >{`${item.name}: ${item.content.slice(0, 120)}`}</Text>
                  ))}
                </Picker>
              </Section>
              <Section title="When">
                <ActionRow
                  label={
                    draft.localDate
                      ? `Date: ${dateLabel(draft.localDate)}`
                      : 'Choose date'
                  }
                  onPress={() => chooseDate('date')}
                  disabled={state.saving}
                />
                <ActionRow
                  label={
                    draft.localTime
                      ? `Time: ${draft.localTime}`
                      : 'Choose exact time'
                  }
                  onPress={() => chooseDate('time')}
                  disabled={state.saving}
                />
                {picker ? (
                  <>
                    <DatePicker
                      key={picker}
                      title={picker === 'date' ? 'Date' : 'Time'}
                      selection={selected}
                      onDateChange={setSelected}
                      displayedComponents={
                        picker === 'date' ? ['date'] : ['hourAndMinute']
                      }
                    />
                    <ActionRow
                      label={
                        picker === 'date'
                          ? 'Use selected date'
                          : 'Use selected time'
                      }
                      onPress={() => {
                        state.change(
                          picker === 'date'
                            ? { localDate: localCalendarDate(selected) }
                            : { localTime: localClockTime(selected) },
                        );
                        setPicker(null);
                      }}
                    />
                  </>
                ) : null}
                <Text>{`Time zone: ${draft.timeZone}`}</Text>
                {draft.timeZone !== deviceTimeZone() ? (
                  <ActionRow
                    label={`Use ${deviceTimeZone()}`}
                    onPress={() => state.change({ timeZone: deviceTimeZone() })}
                  />
                ) : null}
              </Section>
              <Section
                title="Remind me"
                footer={
                  <Text>
                    A reply only counts when that person uses Reply on the
                    selected source. Unrelated messages do not cancel the
                    reminder.
                  </Text>
                }
              >
                <Picker
                  label="Condition"
                  selection={followupConditionKey(draft)}
                  onSelectionChange={state.selectCondition}
                  modifiers={[pickerStyle('menu'), disabled(state.saving)]}
                >
                  <Text modifiers={[tag('')]}>Choose condition</Text>
                  <Text modifiers={[tag('none')]}>Always</Text>
                  {draft.source?.kind === 'comment' ? (
                    <Text modifiers={[tag('task_completed')]}>
                      If the task is still open
                    </Text>
                  ) : null}
                  {people.map((person) => (
                    <Text
                      key={person.userId}
                      modifiers={[tag(`reply:${person.userId}`)]}
                    >{`If ${person.name} has not replied`}</Text>
                  ))}
                </Picker>
              </Section>
              <Section>
                <ActionRow
                  label={state.saving ? 'Saving…' : 'Save reminder'}
                  onPress={state.save}
                  disabled={state.saving || state.stale}
                />
              </Section>
            </>
          ) : null}
          {data ? (
            <Section title="Notifications">
              {!data.deliveryEnabled ? (
                <Text>
                  Server reminders are not enabled on this service yet. Saved
                  reminders will not notify you until delivery is available.
                </Text>
              ) : (
                <Text>
                  Notifications must be enabled and this device registered to
                  receive reminders while the app is closed.
                </Text>
              )}
              {state.delivery ? <Text>{state.delivery}</Text> : null}
              <ActionRow
                label="Enable reminders on this device"
                onPress={() => void state.checkNotifications()}
                disabled={!data.deliveryEnabled}
              />
            </Section>
          ) : null}
          {data && !['cancelled', 'resolved'].includes(data.followup.state) ? (
            <Section>
              <ActionRow
                label="Mark resolved"
                onPress={() => state.action('resolve')}
                disabled={state.saving}
              />
              <ActionRow
                label="Cancel reminder"
                onPress={() => state.action('cancel')}
                disabled={state.saving}
                color={palette.red}
              />
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
