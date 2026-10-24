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
import {
  repositoryRunLabel,
  repositoryScopeLabel,
} from '@/lib/repositoryRoutingView';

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
          {state.learning ? (
            <Section
              title="Saved repository choices"
              footer={
                <Text>
                  These choices are private to you on this computer. Changing a
                  saved choice affects future requests and leaves existing
                  worktrees intact.
                </Text>
              }
            >
              {!state.learning.associations.length ? (
                <Text>No saved choices for this request.</Text>
              ) : null}
              {state.learning.associations.map((association) => {
                const repo = state.routing?.candidates.find(
                  (item) => item.id === association.repositoryId,
                );
                const label = `${association.kind === 'link' ? 'Linked' : 'Learned from your choice'}: ${repo?.name ?? association.repositoryId} for ${repositoryScopeLabel(association.scope)}`;
                return (
                  <ActionRow
                    key={`${association.scope}:${association.kind}`}
                    label={`Forget ${label}`}
                    onPress={() => state.forget(association)}
                    disabled={state.saving}
                  />
                );
              })}
              {state.currentRepository
                ? state.learning.scopes
                    .filter(
                      (scope) =>
                        !state.learning!.associations.some(
                          (item) =>
                            item.scope === scope &&
                            item.kind === 'link' &&
                            item.repositoryId === state.currentRepository!.id,
                        ),
                    )
                    .map((scope) => (
                      <ActionRow
                        key={scope}
                        label={`Use ${state.currentRepository!.name} for ${repositoryScopeLabel(scope)}`}
                        onPress={() => state.link(scope)}
                        disabled={state.saving}
                      />
                    ))
                : null}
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
