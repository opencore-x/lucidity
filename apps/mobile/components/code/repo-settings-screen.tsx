import * as React from 'react';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { ArchivedWorktrees } from './ArchivedWorktrees';
import {
  Button,
  HStack,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  lineLimit,
  padding,
  shapes,
  textFieldStyle,
  textInputAutocapitalization,
  textSelection,
} from '@/lib/ui/modifiers';
import { ListScreen, underTitle } from '@/components/native/ListScreen';
import { useNativePalette } from '@/components/automations/nativeRows';
import { shortRepo } from '@/components/native/lucidChatShared';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import {
  copyMatchNote,
  sameSettings,
  useRepoSettings,
  type RepoSettingsDraft,
} from './use-repo-settings';

// Paths, commands and branch names: never capitalised or corrected.
const literal = [
  textFieldStyle('plain'),
  frame({ maxWidth: Infinity }),
  textInputAutocapitalization('never'),
  autocorrectionDisabled(true),
];

function Form({
  initial,
  state,
}: {
  initial: RepoSettingsDraft;
  state: ReturnType<typeof useRepoSettings>;
}) {
  const palette = useNativePalette();
  const copy = useNativeState(initial.copy);
  const setup = useNativeState(initial.setup);
  const baseRef = useNativeState(initial.baseRef);
  const archiveScript = useNativeState(initial.archiveScript);
  // The mirror only decides whether Save is live. Saving reads the native values, because a
  // SwiftUI field can show text newer than its last change callback.
  const [draft, setDraft] = React.useState(initial);
  const [stored, setStored] = React.useState(initial);
  useNativeTextChange(copy, (text) => setDraft((all) => ({ ...all, copy: text })));
  useNativeTextChange(setup, (text) => setDraft((all) => ({ ...all, setup: text })));
  useNativeTextChange(baseRef, (text) => setDraft((all) => ({ ...all, baseRef: text })));
  useNativeTextChange(archiveScript, (text) => setDraft((all) => ({ ...all, archiveScript: text })));
  const canSave = state.connected && !state.saving && !sameSettings(draft, stored);
  const save = async () => {
    const next = await state.save({
      ...draft,
      copy: copy.get(),
      setup: setup.get(),
      baseRef: baseRef.get(),
      archiveScript: archiveScript.get(),
    });
    if (next) {
      setStored(next);
      setDraft(next);
    }
  };
  return (
    <>
      <Section
        modifiers={[underTitle()]}
        footer={
          state.places ? (
            <Text modifiers={[textSelection(true)]}>
              {`${state.places.root}\nWorktrees in ${state.places.worktrees}`}
            </Text>
          ) : undefined
        }
      >
        <HStack spacing={12}>
          <Text>Repository</Text>
          <Spacer />
          <Text modifiers={[foregroundStyle(palette.muted), lineLimit(1)]}>
            {shortRepo(state.repoId)}
          </Text>
        </HStack>
      </Section>
      <ArchivedWorktrees key={state.repoId} repoId={state.repoId} />
      <Section
        title="Base branch"
        footer={
          <Text>
            New worktrees start from this branch. Leave it empty to use the repository’s
            default.
          </Text>
        }
      >
        <TextField
          text={baseRef}
          placeholder="origin/main"
          modifiers={[...literal, disabled(state.saving)]}
        />
      </Section>
      <Section
        title="Files to copy"
        footer={
          <Text>
            {`Files Git ignores, such as .env, copied from the main checkout into each new worktree. One per line.${copyMatchNote(state.places, stored)}`}
          </Text>
        }
      >
        <TextField
          text={copy}
          placeholder=".env"
          axis="vertical"
          modifiers={[...literal, disabled(state.saving)]}
        />
      </Section>
      <Section
        title="Setup command"
        footer={
          <Text>
            Runs on your computer in each new worktree once the files are copied, and again
            when an archived worktree is restored.
          </Text>
        }
      >
        <TextField
          text={setup}
          placeholder="pnpm install"
          axis="vertical"
          modifiers={[...literal, disabled(state.saving)]}
        />
      </Section>
      <Section
        title="Archiving"
        footer={
          <Text>
            Archiving frees a worktree’s folder and keeps its work. A deleted branch comes back
            when the worktree is restored.
          </Text>
        }
      >
        <HStack>
          <Text>Archive when its pull request merges</Text>
          <Spacer />
          <Toggle
            isOn={draft.archiveOnMerge}
            onIsOnChange={(on) => setDraft((all) => ({ ...all, archiveOnMerge: on }))}
            modifiers={[labelsHidden(), disabled(state.saving)]}
          />
        </HStack>
        <HStack>
          <Text>Delete the branch on archive</Text>
          <Spacer />
          <Toggle
            isOn={draft.deleteBranchOnArchive}
            onIsOnChange={(on) => setDraft((all) => ({ ...all, deleteBranchOnArchive: on }))}
            modifiers={[labelsHidden(), disabled(state.saving)]}
          />
        </HStack>
      </Section>
      <Section
        title="Archive command"
        footer={
          <Text>
            Runs in a worktree just before it is archived. If it fails, the worktree is kept.
          </Text>
        }
      >
        <TextField
          text={archiveScript}
          placeholder="docker compose down"
          axis="vertical"
          modifiers={[...literal, disabled(state.saving)]}
        />
      </Section>
      <Section
        footer={
          state.saveError ? (
            <Text modifiers={[foregroundStyle(palette.red), textSelection(true)]}>
              {state.saveError}
            </Text>
          ) : state.saved && !canSave ? (
            <Text>Saved. New worktrees use these settings.</Text>
          ) : undefined
        }
      >
        <Button onPress={() => void save()} modifiers={[buttonStyle('plain'), disabled(!canSave)]}>
          <Text
            modifiers={[
              foregroundStyle(canSave ? palette.accent : palette.muted),
              font({ size: 16, weight: 'semibold' }),
              frame({ maxWidth: Infinity, alignment: 'center' }),
              padding({ vertical: 4 }),
              contentShape(shapes.rectangle()),
            ]}
          >
            {state.saving ? 'Saving…' : 'Save'}
          </Text>
        </Button>
      </Section>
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
        <Section modifiers={[underTitle()]}>
          <Text modifiers={[foregroundStyle('secondary'), textSelection(true)]}>
            {state.error?.message ??
              (state.connected
                ? 'Reading this repository’s settings…'
                : 'Connect your computer to change how its worktrees are set up.')}
          </Text>
          {state.error ? (
            <Button
              label="Try again"
              onPress={() => void state.refetch()}
              modifiers={[disabled(!state.connected || state.isFetching)]}
            />
          ) : null}
        </Section>
      )}
      <ListBottomInset />
    </ListScreen>
  );
}
