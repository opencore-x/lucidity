import { View } from 'react-native';
import { Action, Copy, Panel } from '@/components/automations/controls';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function ArchivedWorktrees({ repoId }: { repoId: string }) {
  const state = useArchivedWorktrees(repoId);
  return (
    <Panel>
      <Copy title>Archived worktrees</Copy>
      <Copy muted>
        Restore a worktree to bring back its files and conversation. Find it in Code’s worktree
        menu.
      </Copy>
      {state.error ? <Copy>{state.error}</Copy> : null}
      {state.loading ? <Copy>Loading archived worktrees…</Copy> : null}
      {!state.loading && !state.error && !state.workers.length ? (
        <Copy muted>No archived worktrees.</Copy>
      ) : null}
      {state.workers.map((worker) => (
        <View key={worker.workerId} style={{ gap: 8 }}>
          <Copy>{worker.title}</Copy>
          {worker.branch ? <Copy muted>{worker.branch}</Copy> : null}
          <Action
            label={state.restoringId === worker.workerId ? 'Restoring…' : 'Restore worktree'}
            disabled={!state.connected || !!state.restoringId}
            onPress={() => void state.restore(worker.workerId)}
          />
        </View>
      ))}
      {state.restoreError ? <Copy>{state.restoreError}</Copy> : null}
      {state.restored ? <Copy>Restored. Open it from the worktree menu in Code.</Copy> : null}
      <Action
        label="Refresh archived worktrees"
        secondary
        disabled={!state.connected || state.loading || !!state.restoringId}
        onPress={state.refresh}
      />
    </Panel>
  );
}
