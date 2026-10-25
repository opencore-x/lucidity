import * as React from 'react';
import { Stack } from 'expo-router';
import {
  Button,
  HStack,
  Host,
  Image,
  ProgressView,
  Section,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowInsets,
  shapes,
} from '@/lib/ui/modifiers';
import { ListScreen, underTitle } from '@/components/native/ListScreen';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { useNativePalette } from '@/components/automations/nativeRows';
import { useArchivedWorktreeBrowser } from './use-archived-worktree-browser';

export default function ArchivedWorktreesScreen() {
  const state = useArchivedWorktreeBrowser();
  const palette = useNativePalette();
  const headerRight = React.useCallback(
    () => (
      <Host matchContents colorScheme={palette.scheme}>
        <Button
          onPress={state.refresh}
          modifiers={[
            buttonStyle('borderless'),
            disabled(!state.connected || state.loading || !!state.restoringId),
            accessibilityLabel('Refresh archived worktrees'),
          ]}>
          <Image
            systemName="arrow.clockwise"
            size={20}
            modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}
          />
        </Button>
      </Host>
    ),
    [palette.scheme, state.refresh, state.connected, state.loading, state.restoringId]
  );
  return (
    <ListScreen title="Archived worktrees">
      <Stack.Screen options={{ headerSearchBarOptions: state.searchBarOptions, headerRight }} />
      {state.error || state.restoreError || state.restored ? (
        <Section>
          {state.error ? <Text>{state.error}</Text> : null}
          {state.restoreError ? (
            <Text modifiers={[foregroundStyle(palette.red)]}>{state.restoreError}</Text>
          ) : null}
          {state.restored ? <Text>Restored. Find it in Code’s worktree menu.</Text> : null}
        </Section>
      ) : null}
      <Section title={state.summary} modifiers={[underTitle()]}>
        {state.loading ? <Text>Loading worktrees…</Text> : null}
        {!state.loading && !state.error && !state.workers.length ? (
          <Text>{state.empty}</Text>
        ) : null}
        {state.workers.map((worker) => (
          <HStack
            key={worker.workerId}
            spacing={12}
            modifiers={[listRowInsets({ top: 8, bottom: 8, leading: 16, trailing: 12 })]}>
            <VStack
              alignment="leading"
              spacing={3}
              modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
              <Text modifiers={[font({ size: 16, weight: 'semibold' }), lineLimit(1)]}>
                {worker.title}
              </Text>
              {worker.branch ? (
                <Text modifiers={[font({ size: 12 }), foregroundStyle('secondary'), lineLimit(1)]}>
                  {worker.branch}
                </Text>
              ) : null}
            </VStack>
            <Button
              onPress={() => void state.restore(worker.workerId)}
              modifiers={[
                buttonStyle('plain'),
                disabled(!state.connected || !!state.restoringId),
                accessibilityLabel(
                  `${state.restoringId === worker.workerId ? 'Restoring' : 'Restore'} ${worker.title}, ${worker.branch ?? 'worktree'}`
                ),
              ]}>
              {state.restoringId === worker.workerId ? (
                <ProgressView modifiers={[frame({ width: 44, height: 44 })]} />
              ) : (
                <Image
                  systemName="arrow.uturn.backward"
                  size={20}
                  color={state.connected && !state.restoringId ? palette.accent : palette.muted}
                  modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}
                />
              )}
            </Button>
          </HStack>
        ))}
      </Section>
      <ListBottomInset />
    </ListScreen>
  );
}
