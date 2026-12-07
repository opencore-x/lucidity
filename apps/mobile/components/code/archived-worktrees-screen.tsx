import * as React from 'react';
import { Stack } from 'expo-router';
import {
  Button,
  HStack,
  Host,
  Image,
  ProgressView,
  Section,
  SwipeActions,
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
  tint,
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
            disabled(!state.connected || state.loading || state.busy),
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
    [palette.scheme, state.refresh, state.connected, state.loading, state.busy]
  );
  return (
    <ListScreen title="Archived worktrees">
      <Stack.Screen options={{ headerSearchBarOptions: state.searchBarOptions, headerRight }} />
      {state.error || state.actionError ? (
        <Section>
          {state.error ? <Text>{state.error}</Text> : null}
          {state.actionError ? (
            <Text modifiers={[foregroundStyle(palette.red)]}>{state.actionError}</Text>
          ) : null}
        </Section>
      ) : null}
      <Section
        title={state.summary}
        footer={
          state.canDelete && state.workers.length ? (
            <Text>Swipe a worktree to delete it for good.</Text>
          ) : undefined
        }
        modifiers={[underTitle()]}>
        {state.loading ? <Text>Loading worktrees…</Text> : null}
        {!state.loading && !state.error && !state.workers.length ? (
          <Text>{state.empty}</Text>
        ) : null}
        {state.workers.map((worker) => {
          const restoring = state.restoringId === worker.workerId;
          const deleting = state.deletingId === worker.workerId;
          return (
            <SwipeActions key={worker.workerId}>
              <HStack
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
                    <Text
                      modifiers={[font({ size: 12 }), foregroundStyle('secondary'), lineLimit(1)]}>
                      {worker.branch}
                    </Text>
                  ) : null}
                </VStack>
                <Button
                  onPress={() => void state.restore(worker.workerId)}
                  modifiers={[
                    buttonStyle('plain'),
                    disabled(!state.connected || state.busy),
                    accessibilityLabel(
                      `${restoring ? 'Restoring' : deleting ? 'Deleting' : 'Restore'} ${worker.title}, ${worker.branch ?? 'worktree'}`
                    ),
                  ]}>
                  {restoring || deleting ? (
                    <ProgressView modifiers={[frame({ width: 44, height: 44 })]} />
                  ) : (
                    <Image
                      systemName="arrow.uturn.backward"
                      size={20}
                      color={state.connected && !state.busy ? palette.accent : palette.muted}
                      modifiers={[
                        frame({ width: 44, height: 44 }),
                        contentShape(shapes.rectangle()),
                      ]}
                    />
                  )}
                </Button>
              </HStack>
              {state.canDelete ? (
                <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
                  {/* Not the destructive role: SwiftUI would hide the row before the question
                      is answered. */}
                  <Button
                    label="Delete"
                    systemImage="trash"
                    onPress={() => void state.remove(worker.workerId)}
                    modifiers={[tint(palette.red), disabled(!state.connected || state.busy)]}
                  />
                </SwipeActions.Actions>
              ) : null}
            </SwipeActions>
          );
        })}
      </Section>
      <ListBottomInset />
    </ListScreen>
  );
}
