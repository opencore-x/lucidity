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
import { repositoryRunLabel } from '@/lib/repositoryRoutingView';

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
