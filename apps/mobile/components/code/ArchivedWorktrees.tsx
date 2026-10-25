import * as React from 'react';
import { Section, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, lineLimit } from '@/lib/ui/modifiers';
import { ActionRow } from '@/components/automations/nativeRows';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function ArchivedWorktrees({ repoId }: { repoId: string }) {
  const state = useArchivedWorktrees(repoId);
  return (
    <Section
      title="Archived worktrees"
      footer={
        <Text>
          Restore a worktree to bring back its files and conversation. Find it in Code’s worktree
          menu.
        </Text>
      }>
      {state.error ? <Text>{state.error}</Text> : null}
      {state.loading ? <Text>Loading archived worktrees…</Text> : null}
      {!state.loading && !state.error && !state.workers.length ? (
        <Text>No archived worktrees.</Text>
      ) : null}
      {state.workers.map((worker) => (
        <React.Fragment key={worker.workerId}>
          <Text modifiers={[font({ weight: 'semibold' }), lineLimit()]}>{worker.title}</Text>
          {worker.branch ? (
            <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary'), lineLimit()]}>
              {worker.branch}
            </Text>
          ) : null}
          <ActionRow
            label={state.restoringId === worker.workerId ? 'Restoring…' : 'Restore worktree'}
            symbol="arrow.uturn.backward"
            busy={state.restoringId === worker.workerId}
            disabled={!state.connected || !!state.restoringId}
            onPress={() => void state.restore(worker.workerId)}
          />
        </React.Fragment>
      ))}
      {state.restoreError ? <Text>{state.restoreError}</Text> : null}
      {state.restored ? <Text>Restored. Open it from the worktree menu in Code.</Text> : null}
      <ActionRow
        label="Refresh archived worktrees"
        symbol="arrow.clockwise"
        disabled={!state.connected || state.loading || !!state.restoringId}
        onPress={state.refresh}
      />
    </Section>
  );
}
