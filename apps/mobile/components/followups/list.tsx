import { Stack } from 'expo-router';
import { Host, List, Section, Text } from '@expo/ui/swift-ui';
import { font, listStyle } from '@/lib/ui/modifiers';
import {
  ActionRow,
  ListRow,
  useNativePalette,
} from '@/components/automations/nativeRows';
import { followupStateLabel } from '@/lib/followupView';
import { useFollowups } from './use-list';
export default function FollowupsScreen() {
  const state = useFollowups(),
    palette = useNativePalette();
  return (
    <>
      <Stack.Screen options={{ title: 'Private follow-ups' }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List modifiers={[listStyle('insetGrouped'), font({ size: 17 })]}>
          <Section>
            <Text>
              Reminders you asked Lucid to create from comments and messages.
            </Text>
            {state.isPending ? (
              <Text>Loading reminders…</Text>
            ) : state.isError ? (
              <Text>Could not load your reminders.</Text>
            ) : !state.rows.length ? (
              <Text>
                No follow-ups yet. Ask “@lucid remind me of this” in a comment
                or message.
              </Text>
            ) : null}
            <ActionRow label="Refresh" onPress={() => void state.refetch()} />
          </Section>
          <Section>
            {state.rows.map((row) => (
              <ListRow
                key={row.id}
                title={row.text?.slice(0, 160) || 'Private follow-up'}
                subtitle={`${followupStateLabel[row.state]}${row.scheduledAt ? ` · ${new Date(row.scheduledAt).toLocaleString([], { timeZone: row.timeZone ?? undefined })} (${row.timeZone})` : ''}`}
                wrap
                onPress={() => state.open(row.id)}
              />
            ))}
          </Section>
          {state.rows.length === 100 ? (
            <Section>
              <Text>Showing your latest 100 follow-ups.</Text>
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
