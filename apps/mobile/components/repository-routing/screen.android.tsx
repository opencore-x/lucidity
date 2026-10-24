import { ScrollView } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Action,
  Copy,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
import { ROUTING_CONSENT_DISCLOSURE } from '@lucidity/shared';
import { useRepositoryRouting } from './use-routing';
import {
  repositoryRunLabel,
  repositoryScopeLabel,
} from '@/lib/repositoryRoutingView';

export default function RepositoryRoutingScreen() {
  const state = useRepositoryRouting(),
    colors = useAutomationColors(),
    insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title: 'Repository' }} />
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
            {state.loading
              ? 'Loading request…'
              : (state.data?.invocation.detail ?? 'Request unavailable.')}
          </Copy>
          {!state.connected ? (
            <Copy>
              Your computer is offline or a different computer is paired. Saved
              work stays available when its computer reconnects.
            </Copy>
          ) : null}
          {state.error ? <Copy>{state.error}</Copy> : null}
          <Action
            label="Refresh"
            onPress={state.refresh}
            disabled={state.saving}
          />
          {state.active ? (
            <Action
              label="Stop Lucid"
              onPress={state.stop}
              disabled={state.saving}
            />
          ) : null}
        </Panel>
        {state.routing?.runs.length ? (
          <Panel>
            <Copy title>Worktrees</Copy>
            {[...state.routing.runs].reverse().map((run) => (
              <Action
                key={run.runId}
                label={`Open ${run.repositoryName} · ${repositoryRunLabel(run.state)}`}
                onPress={() => state.open(run)}
              />
            ))}
          </Panel>
        ) : null}
        {state.active && state.routing ? (
          <Panel>
            <Copy title>
              {state.routing.runs.length
                ? 'Change repository'
                : 'Choose repository'}
            </Copy>
            <Copy>
              Changing repositories stops the previous run and preserves its
              worktree. The new destination is verified before editing.
            </Copy>
            {state.routing.candidates.map((repo) => (
              <Action
                key={repo.id}
                label={repo.name}
                disabled={state.saving}
                onPress={() => state.choose(repo.id)}
              />
            ))}
            {!state.routing.candidates.length ? (
              <Copy>
                No available repositories. Add a repository on your computer,
                then retry.
              </Copy>
            ) : null}
            <Action
              label="Retry repository selection"
              onPress={() => state.choose()}
              disabled={state.saving}
            />
          </Panel>
        ) : null}
        {state.learning ? (
          <Panel>
            <Copy title>Saved repository choices</Copy>
            <Copy>
              These choices are private to you on this computer. Changing a
              saved choice affects future requests and leaves existing worktrees
              intact.
            </Copy>
            {!state.learning.associations.length ? (
              <Copy>No saved choices for this request.</Copy>
            ) : null}
            {state.learning.associations.map((association) => {
              const repo = state.routing?.candidates.find(
                (item) => item.id === association.repositoryId,
              );
              const label = `${association.kind === 'link' ? 'Linked' : 'Learned from your choice'}: ${repo?.name ?? association.repositoryId} for ${repositoryScopeLabel(association.scope)}`;
              return (
                <Action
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
                    <Action
                      key={scope}
                      label={`Use ${state.currentRepository!.name} for ${repositoryScopeLabel(scope)}`}
                      onPress={() => state.link(scope)}
                      disabled={state.saving}
                    />
                  ))
              : null}
          </Panel>
        ) : null}
        {state.data ? (
          <Panel>
            <Copy title>Automatic repository selection</Copy>
            <Copy>{ROUTING_CONSENT_DISCLOSURE.body}</Copy>
            {state.consent?.granted ? (
              <Action
                label="Turn off repository routing"
                onPress={state.revoke}
                disabled={state.saving}
              />
            ) : (
              <Action
                label="Allow repository routing"
                onPress={state.allow}
                disabled={state.saving || !state.consent}
              />
            )}
          </Panel>
        ) : null}
      </ScrollView>
    </>
  );
}
