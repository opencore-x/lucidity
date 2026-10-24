import { Stack } from 'expo-router';
import { Host, List, Section, Text } from '@expo/ui/swift-ui';
import { font, listStyle } from '@/lib/ui/modifiers';
import {
  ActionRow,
  ListRow,
  useNativePalette,
} from '@/components/automations/nativeRows';
import { ROUTING_CONSENT_DISCLOSURE } from '@lucidity/shared';
import { useRepositoryRouting } from './use-routing';
import { repositoryRunLabel } from '@/lib/repositoryRoutingView';

export default function RepositoryRoutingScreen() {
  const state = useRepositoryRouting(),
    palette = useNativePalette();
  return (
    <>
      <Stack.Screen options={{ title: 'Repository' }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List modifiers={[listStyle('insetGrouped'), font({ size: 17 })]}>
          <Section>
            <Text>
              {state.loading
                ? 'Loading request…'
                : (state.data?.invocation.detail ?? 'Request unavailable.')}
            </Text>
            {!state.connected ? (
              <Text>
                Your computer is offline or a different computer is paired.
                Saved work stays available when its computer reconnects.
              </Text>
            ) : null}
            {state.error ? <Text>{state.error}</Text> : null}
            <ActionRow
              label="Refresh"
              onPress={state.refresh}
              disabled={state.saving}
            />
            {state.active ? (
              <ActionRow
                label="Stop Lucid"
                onPress={state.stop}
                disabled={state.saving}
              />
            ) : null}
          </Section>
          {state.routing?.runs.length ? (
            <Section title="Worktrees">
              {[...state.routing.runs].reverse().map((run) => (
                <ListRow
                  key={run.runId}
                  title={run.repositoryName}
                  subtitle={repositoryRunLabel(run.state)}
                  wrap
                  onPress={() => state.open(run)}
                />
              ))}
            </Section>
          ) : null}
          {state.active && state.routing ? (
            <Section
              title={
                state.routing.runs.length
                  ? 'Change repository'
                  : 'Choose repository'
              }
              footer={
                <Text>
                  Changing repositories stops the previous run and preserves its
                  worktree. The new destination is verified before editing.
                </Text>
              }
            >
              {state.routing.candidates.map((repo) => (
                <ActionRow
                  key={repo.id}
                  label={repo.name}
                  disabled={state.saving}
                  onPress={() => state.choose(repo.id)}
                />
              ))}
              {!state.routing.candidates.length ? (
                <Text>
                  No available repositories. Add a repository on your computer,
                  then retry.
                </Text>
              ) : null}
              <ActionRow
                label="Retry repository selection"
                onPress={() => state.choose()}
                disabled={state.saving}
              />
            </Section>
          ) : null}
          {state.data ? (
            <Section title="Automatic repository selection">
              <Text>{ROUTING_CONSENT_DISCLOSURE.body}</Text>
              {state.consent?.granted ? (
                <ActionRow
                  label="Turn off repository routing"
                  onPress={state.revoke}
                  disabled={state.saving}
                />
              ) : (
                <ActionRow
                  label="Allow repository routing"
                  onPress={state.allow}
                  disabled={state.saving || !state.consent}
                />
              )}
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
