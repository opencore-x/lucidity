import { ScrollView } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Action,
  Copy,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
import { followupStateLabel } from '@/lib/followupView';
import { useFollowups } from './use-list';
export default function FollowupsScreen() {
  const state = useFollowups(),
    colors = useAutomationColors(),
    insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title: 'Private follow-ups' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <Panel>
          <Copy>
            Reminders you asked Lucid to create from comments and messages.
          </Copy>
          {state.isPending ? (
            <Copy>Loading reminders…</Copy>
          ) : state.isError ? (
            <Copy>Could not load your reminders.</Copy>
          ) : !state.rows.length ? (
            <Copy>
              No follow-ups yet. Ask “@lucid remind me of this” in a comment or
              message.
            </Copy>
          ) : null}
          <Action
            label="Refresh"
            onPress={() => void state.refetch()}
            secondary
          />
        </Panel>
        {state.rows.map((row) => (
          <Panel key={row.id}>
            <Copy>{followupStateLabel[row.state]}</Copy>
            {row.scheduledAt ? (
              <Copy>{`${new Date(row.scheduledAt).toLocaleString([], { timeZone: row.timeZone ?? undefined })} (${row.timeZone})`}</Copy>
            ) : null}
            <Action
              label={row.text?.slice(0, 160) || 'Private follow-up'}
              onPress={() => state.open(row.id)}
              secondary
            />
          </Panel>
        ))}
        {state.rows.length === 100 ? (
          <Copy>Showing your latest 100 follow-ups.</Copy>
        ) : null}
      </ScrollView>
    </>
  );
}
