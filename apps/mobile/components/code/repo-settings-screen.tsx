import * as React from 'react';
import { Stack } from 'expo-router';
import {
  Host,
  List,
  Section,
  Text,
  TextField,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  textSelection,
  font,
  frame,
  accessibilityLabel,
  foregroundStyle,
  padding,
  disabled,
} from '@/lib/ui/modifiers';
import {
  autocorrectionDisabled,
  textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import {
  ActionRow,
  useNativePalette,
} from '@/components/automations/nativeRows';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { shortRepo } from '@/components/native/lucidChatShared';
import { useRepoSettings, type RepoSettingsDraft } from './use-repo-settings';

const note = (text: string) => (
  <Text modifiers={[font({ size: 13 })]}>{text}</Text>
);

// The fields save together, so each reads its native state when Save is pressed: a SwiftUI field
// can show text newer than its last change callback.
function Form({
  initial,
  state,
}: {
  initial: RepoSettingsDraft;
  state: ReturnType<typeof useRepoSettings>;
}) {
  const copy = useNativeState(initial.copy);
  const setup = useNativeState(initial.setup);
  const baseRef = useNativeState(initial.baseRef);
  // Paths, commands and branch names: never capitalised or corrected.
  const code = [
    font({ design: 'monospaced', size: 15 }),
    textInputAutocapitalization('never'),
    autocorrectionDisabled(true),
    disabled(state.saving),
  ];
  return (
    <>
      <Section
        title="Files to copy"
        footer={note(
          'Files Git ignores, such as .env, copied from the main checkout into each new worktree. One per line.',
        )}
      >
        <TextField
          text={copy}
          placeholder=".env"
          axis="vertical"
          modifiers={[
            ...code,
            frame({ minHeight: 66 }),
            accessibilityLabel('Files to copy, one per line'),
          ]}
        />
      </Section>
      <Section
        title="Setup command"
        footer={note(
          'Runs on your computer in each new worktree once the files are copied, and again when an archived worktree is restored.',
        )}
      >
        <TextField
          text={setup}
          placeholder="pnpm install"
          axis="vertical"
          modifiers={[
            ...code,
            frame({ minHeight: 44 }),
            accessibilityLabel('Setup command'),
          ]}
        />
      </Section>
      <Section
        title="Base branch"
        footer={note(
          'New worktrees start from this branch. Leave it empty to use the repository’s default.',
        )}
      >
        <TextField
          text={baseRef}
          placeholder="origin/main"
          modifiers={[...code, accessibilityLabel('Base branch')]}
        />
      </Section>
      <Section>
        <ActionRow
          symbol="checkmark.circle"
          label={state.saving ? 'Saving…' : 'Save'}
          busy={state.saving}
          disabled={state.saving || !state.connected}
          onPress={() =>
            void state.save({
              copy: copy.get(),
              setup: setup.get(),
              baseRef: baseRef.get(),
            })
          }
        />
        {state.saveError ? (
          <Text modifiers={[textSelection(true)]}>{state.saveError}</Text>
        ) : state.saved ? (
          <Text modifiers={[font({ size: 15 }), foregroundStyle('secondary')]}>
            Saved. New worktrees use these settings.
          </Text>
        ) : null}
      </Section>
    </>
  );
}

export default function RepoSettingsScreen() {
  const state = useRepoSettings();
  const palette = useNativePalette();
  return (
    <>
      <Stack.Screen
        options={{ title: state.repoId ? shortRepo(state.repoId) : 'Repository' }}
      />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            font({ size: 17 }),
            padding({
              horizontal: palette.gutter,
              top: LARGE_TITLE_CONTENT_GAP,
            }),
          ]}
        >
          {state.data ? (
            <Form initial={state.data} state={state} />
          ) : (
            <Section>
              <Text modifiers={[textSelection(true)]}>
                {state.error?.message ??
                  (state.connected
                    ? 'Reading this repository’s settings…'
                    : 'Connect your computer to change how its worktrees are set up.')}
              </Text>
              {state.error ? (
                <ActionRow
                  symbol="arrow.clockwise"
                  label="Try again"
                  disabled={!state.connected || state.isFetching}
                  onPress={() => void state.refetch()}
                />
              ) : null}
            </Section>
          )}
        </List>
      </Host>
    </>
  );
}
