import { router } from 'expo-router';
import { Section, Text } from '@expo/ui/swift-ui';
import { ListRow } from '@/components/automations/nativeRows';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function ArchivedWorktrees({ repoId }: { repoId: string }) {
  const state = useArchivedWorktrees(repoId);
  return (
    <Section footer={state.error ? <Text>{state.error}</Text> : undefined}>
      <ListRow
        title="Archived worktrees"
        symbol="archivebox"
        subtitle={state.canDelete ? 'Restore or delete' : 'Browse and restore'}
        trailing={state.loading ? '…' : String(state.workers.length)}
        onPress={() => router.push({ pathname: '/archived-worktrees', params: { repoId } })}
      />
    </Section>
  );
}
