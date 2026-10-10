import * as React from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import {
  Action,
  Copy,
  Field,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
import { shortRepo } from '@/components/native/lucidChatShared';
import { useRepoSettings, type RepoSettingsDraft } from './use-repo-settings';

function Form({
  initial,
  state,
}: {
  initial: RepoSettingsDraft;
  state: ReturnType<typeof useRepoSettings>;
}) {
  const [draft, setDraft] = React.useState(initial);
  const field = (key: keyof RepoSettingsDraft) => ({
    value: draft[key],
    onChangeText: (text: string) => setDraft((all) => ({ ...all, [key]: text })),
    editable: !state.saving,
    autoCapitalize: 'none' as const,
    autoCorrect: false,
  });
  return (
    <>
      <Panel>
        <Copy title>Files to copy</Copy>
        <Field label="Files to copy, one per line" multiline placeholder=".env" {...field('copy')} />
        <Copy muted>
          Files Git ignores, such as .env, copied from the main checkout into
          each new worktree. One per line.
        </Copy>
      </Panel>
      <Panel>
        <Copy title>Setup command</Copy>
        <Field label="Setup command" multiline placeholder="pnpm install" {...field('setup')} />
        <Copy muted>
          Runs on your computer in each new worktree once the files are copied,
          and again when an archived worktree is restored.
        </Copy>
      </Panel>
      <Panel>
        <Copy title>Base branch</Copy>
        <Field label="Base branch" placeholder="origin/main" {...field('baseRef')} />
        <Copy muted>
          New worktrees start from this branch. Leave it empty to use the
          repository’s default.
        </Copy>
      </Panel>
      <Panel>
        <Action
          label={state.saving ? 'Saving…' : 'Save'}
          disabled={state.saving || !state.connected}
          onPress={() => void state.save(draft)}
        />
        {state.saveError ? (
          <Copy>{state.saveError}</Copy>
        ) : state.saved ? (
          <Copy muted>Saved. New worktrees use these settings.</Copy>
        ) : null}
      </Panel>
    </>
  );
}

export default function RepoSettingsScreen() {
  const state = useRepoSettings();
  const colors = useAutomationColors();
  const insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen
        options={{ title: state.repoId ? shortRepo(state.repoId) : 'Repository' }}
      />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {state.data ? (
          <Form initial={state.data} state={state} />
        ) : (
          <Panel>
            <Copy>
              {state.error?.message ??
                (state.connected
                  ? 'Reading this repository’s settings…'
                  : 'Connect your computer to change how its worktrees are set up.')}
            </Copy>
            {state.error ? (
              <Action
                label="Try again"
                secondary
                disabled={!state.connected || state.isFetching}
                onPress={() => void state.refetch()}
              />
            ) : null}
          </Panel>
        )}
      </ScrollView>
    </>
  );
}
