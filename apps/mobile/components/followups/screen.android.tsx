import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MenuView } from '@expo/ui/community/menu';
import {
  Host,
  DatePickerDialog,
  TimePickerDialog,
} from '@expo/ui/jetpack-compose';
import {
  Action,
  Copy,
  Field,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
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

function Choice({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: { id: string; title: string }[];
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const colors = useAutomationColors();
  return (
    <View>
      <Copy muted>{label}</Copy>
      <MenuView
        actions={options.map((item) => ({
          ...item,
          state: item.id === value ? ('on' as const) : ('off' as const),
          attributes: { disabled },
        }))}
        onPressAction={({ nativeEvent }) => onChange(nativeEvent.event)}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={label}
          style={{
            minHeight: 48,
            padding: 12,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 12,
          }}
        >
          <Text style={{ color: colors.text, fontSize: 16 }}>
            {options.find((item) => item.id === value)?.title ?? 'Choose…'}
          </Text>
        </View>
      </MenuView>
    </View>
  );
}
export default function FollowupScreen() {
  const state = useFollowup(),
    colors = useAutomationColors(),
    insets = useSafeAreaInsets();
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const { data, draft } = state;
  const people = [
    ...new Map(
      data?.references.map((item) => [item.userId, item]) ?? [],
    ).values(),
  ].filter((item) => item.userId !== data?.followup.invokerId);
  return (
    <>
      <Stack.Screen options={{ title: 'Private follow-up' }} />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.bg }}
        behavior="height"
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: 16,
            gap: 16,
            paddingBottom: insets.bottom + 24,
          }}
        >
          <Panel>
            {data ? (
              <Copy title>{followupStateLabel[data.followup.state]}</Copy>
            ) : null}
            <Copy>
              {state.loading
                ? 'Loading reminder…'
                : (data?.followup.detail ?? 'Reminder unavailable.')}
            </Copy>
            {state.error ? <Copy>{state.error}</Copy> : null}
            <Action
              label="Refresh"
              onPress={state.refresh}
              disabled={state.saving}
              secondary
            />
            {data?.followup.source ? (
              <Action
                label="Open source"
                onPress={() => void state.openSource()}
                secondary
              />
            ) : null}
          </Panel>
          {state.stale ? (
            <Panel>
              <Copy>
                This reminder changed on another device. Your edits are kept.
                Reload the saved version before editing again.
              </Copy>
              <Action
                label="Discard edits and reload"
                onPress={state.discard}
              />
            </Panel>
          ) : null}
          {state.editable && draft ? (
            <>
              <Panel>
                <Copy title>Private reminder</Copy>
                <Choice
                  label="Type"
                  value={draft.kind}
                  options={[
                    { id: 'reminder', title: 'Personal reminder' },
                    { id: 'draft', title: 'Draft to review' },
                  ]}
                  onChange={(kind) =>
                    state.change({ kind: kind as 'reminder' | 'draft' })
                  }
                  disabled={state.saving}
                />
                <Field
                  label={
                    draft.kind === 'draft' ? 'Follow-up draft' : 'Reminder text'
                  }
                  value={draft.text ?? ''}
                  onChangeText={(text) => state.change({ text })}
                  multiline
                  editable={!state.saving}
                />
                <Copy>
                  Only you can see these details. Nothing is sent to the
                  conversation automatically.
                </Copy>
                {draft.kind === 'draft' ? (
                  <Action
                    label="Copy draft"
                    onPress={() => void state.copyDraft()}
                    disabled={!draft.text || state.saving}
                    secondary
                  />
                ) : null}
              </Panel>
              <Panel>
                <Copy title>Source</Copy>
                <Choice
                  label="Message or comment"
                  value={draft.source ? followupSourceId(draft.source) : ''}
                  options={
                    data?.references.map((item) => ({
                      id: followupSourceId(item.source),
                      title: `${item.name}: ${item.content.slice(0, 120)}`,
                    })) ?? []
                  }
                  onChange={state.selectSource}
                  disabled={state.saving}
                />
              </Panel>
              <Panel>
                <Copy title>When</Copy>
                <Action
                  label={
                    draft.localDate
                      ? `Date: ${dateLabel(draft.localDate)}`
                      : 'Choose date'
                  }
                  onPress={() => setPicker('date')}
                  disabled={state.saving}
                  secondary
                />
                <Action
                  label={
                    draft.localTime
                      ? `Time: ${draft.localTime}`
                      : 'Choose exact time'
                  }
                  onPress={() => setPicker('time')}
                  disabled={state.saving}
                  secondary
                />
                <Copy>{`Time zone: ${draft.timeZone}`}</Copy>
                {draft.timeZone !== deviceTimeZone() ? (
                  <Action
                    label={`Use ${deviceTimeZone()}`}
                    onPress={() => state.change({ timeZone: deviceTimeZone() })}
                    secondary
                  />
                ) : null}
              </Panel>
              <Panel>
                <Copy title>Remind me</Copy>
                <Choice
                  label="Condition"
                  value={followupConditionKey(draft)}
                  options={[
                    { id: 'none', title: 'Always' },
                    ...(draft.source?.kind === 'comment'
                      ? [
                          {
                            id: 'task_completed',
                            title: 'If the task is still open',
                          },
                        ]
                      : []),
                    ...people.map((person) => ({
                      id: `reply:${person.userId}`,
                      title: `If ${person.name} has not replied`,
                    })),
                  ]}
                  onChange={state.selectCondition}
                  disabled={state.saving}
                />
                <Copy>
                  A reply only counts when that person uses Reply on the
                  selected source. Unrelated messages do not cancel the
                  reminder.
                </Copy>
                <Action
                  label={state.saving ? 'Saving…' : 'Save reminder'}
                  onPress={state.save}
                  disabled={state.saving || state.stale}
                />
              </Panel>
            </>
          ) : null}
          {data ? (
            <Panel>
              <Copy title>Notifications</Copy>
              <Copy>
                {!data.deliveryEnabled
                  ? 'Server reminders are not enabled on this service yet. Saved reminders will not notify you until delivery is available.'
                  : 'Notifications must be enabled and this device registered to receive reminders while the app is closed.'}
              </Copy>
              {state.delivery ? <Copy>{state.delivery}</Copy> : null}
              <Action
                label="Enable reminders on this device"
                onPress={() => void state.checkNotifications()}
                disabled={!data.deliveryEnabled}
                secondary
              />
            </Panel>
          ) : null}
          {data && !['cancelled', 'resolved'].includes(data.followup.state) ? (
            <Panel>
              <Action
                label="Mark resolved"
                onPress={() => state.action('resolve')}
                disabled={state.saving}
                secondary
              />
              <Action
                label="Cancel reminder"
                onPress={() => state.action('cancel')}
                disabled={state.saving}
                secondary
              />
            </Panel>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {picker && draft ? (
        <Host style={{ width: 0, height: 0 }}>
          {picker === 'date' ? (
            <DatePickerDialog
              initialDate={`${draft.localDate || localCalendarDate(new Date())}T00:00:00.000Z`}
              onDismissRequest={() => setPicker(null)}
              onDateSelected={(date) => {
                state.change({
                  localDate: localCalendarDate(
                    new Date(
                      date.getUTCFullYear(),
                      date.getUTCMonth(),
                      date.getUTCDate(),
                    ),
                  ),
                });
                setPicker(null);
              }}
            />
          ) : (
            <TimePickerDialog
              initialDate={reminderClock(
                draft.localTime || '09:00',
              ).toISOString()}
              onDismissRequest={() => setPicker(null)}
              onDateSelected={(date) => {
                state.change({ localTime: localClockTime(date) });
                setPicker(null);
              }}
            />
          )}
        </Host>
      ) : null}
    </>
  );
}
