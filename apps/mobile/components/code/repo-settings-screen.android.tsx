import * as React from 'react';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { ArchivedWorktrees } from './ArchivedWorktrees';
import { Switch, View } from 'react-native';
import { Action, Copy, Field, Panel } from '@/components/automations/controls';
import { ListScreen } from '@/components/native/ListScreen';
import { shortRepo } from '@/components/native/lucidChatShared';
import {
  copyMatchNote,
  sameSettings,
  useRepoSettings,
  type RepoSettingsDraft,
} from './use-repo-settings';

function Form({
  initial,
  state,
}: {
  initial: RepoSettingsDraft;
  state: ReturnType<typeof useRepoSettings>;
}) {
  const [draft, setDraft] = React.useState(initial);
  const [stored, setStored] = React.useState(initial);
  const canSave = state.connected && !state.saving && !sameSettings(draft, stored);
  const field = (key: 'copy' | 'setup' | 'baseRef' | 'archiveScript') => ({
    value: draft[key],
    onChangeText: (text: string) => setDraft((all) => ({ ...all, [key]: text })),
    editable: !state.saving,
    autoCapitalize: 'none' as const,
    autoCorrect: false,
  });
  const save = async () => {
    const next = await state.save(draft);
    if (next) {
      setStored(next);
      setDraft(next);
    }
  };
  return (
    <>
      <Panel>
        <Copy muted>Repository</Copy>
        <Copy>{shortRepo(state.repoId)}</Copy>
        {state.places ? (
          <Copy muted>{`${state.places.root}\nWorktrees in ${state.places.worktrees}`}</Copy>
        ) : null}
      </Panel>
      <ArchivedWorktrees key={state.repoId} repoId={state.repoId} />
      <Panel>
        <Field label="Base branch" placeholder="origin/main" {...field('baseRef')} />
        <Copy muted>
          New worktrees start from this branch. Leave it empty to use the repository’s default.
        </Copy>
      </Panel>
      <Panel>
        <Field label="Files to copy" multiline placeholder=".env" {...field('copy')} />
        <Copy muted>
          {`Files Git ignores, such as .env, copied from the main checkout into each new worktree. One per line.${copyMatchNote(state.places, stored)}`}
        </Copy>
      </Panel>
      <Panel>
        <Field label="Setup command" multiline placeholder="pnpm install" {...field('setup')} />
        <Copy muted>
          Runs on your computer in each new worktree once the files are copied, and again when an
          archived worktree is restored.
        </Copy>
      </Panel>
      <Panel>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Switch
            accessibilityLabel="Archive when its pull request merges"
            value={draft.archiveOnMerge}
            disabled={state.saving}
            onValueChange={(on) => setDraft((all) => ({ ...all, archiveOnMerge: on }))}
          />
          <View style={{ flex: 1 }}>
            <Copy>Archive when its pull request merges</Copy>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Switch
            accessibilityLabel="Delete the branch on archive"
            value={draft.deleteBranchOnArchive}
            disabled={state.saving}
            onValueChange={(on) => setDraft((all) => ({ ...all, deleteBranchOnArchive: on }))}
          />
          <View style={{ flex: 1 }}>
            <Copy>Delete the branch on archive</Copy>
          </View>
        </View>
        <Copy muted>
          Archiving frees a worktree’s folder and keeps its work. A deleted branch comes back when
          the worktree is restored.
        </Copy>
      </Panel>
      <Panel>
        <Field
          label="Archive command"
          multiline
          placeholder="docker compose down"
          {...field('archiveScript')}
        />
        <Copy muted>
          Runs in a worktree just before it is archived. If it fails, the worktree is kept.
        </Copy>
      </Panel>
      <Action
        label={state.saving ? 'Saving…' : 'Save'}
        disabled={!canSave}
        onPress={() => void save()}
      />
      {state.saveError ? (
        <Copy>{state.saveError}</Copy>
      ) : state.saved && !canSave ? (
        <Copy muted>Saved. New worktrees use these settings.</Copy>
      ) : null}
    </>
  );
}

export default function RepoSettingsScreen() {
  const state = useRepoSettings();
  return (
    <ListScreen title="Repo settings">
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
      <ListBottomInset />
    </ListScreen>
  );
}
