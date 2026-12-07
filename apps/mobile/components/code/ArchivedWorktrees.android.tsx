import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useAutomationColors } from '@/components/automations/controls';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function ArchivedWorktrees({ repoId }: { repoId: string }) {
  const state = useArchivedWorktrees(repoId);
  const colors = useAutomationColors();
  const summary = state.canDelete ? 'Restore or delete' : 'Browse and restore';
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Archived worktrees, ${state.workers.length}. ${summary}`}
        onPress={() => router.push({ pathname: '/archived-worktrees', params: { repoId } })}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 18,
          borderRadius: 20,
          backgroundColor: colors.surface,
        }}>
        <SfIcon name="archivebox" size={22} color={colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: 16 }}>Archived worktrees</Text>
          <Text style={{ color: colors.muted, fontSize: 13 }}>{summary}</Text>
        </View>
        <Text style={{ color: colors.muted }}>{state.loading ? '…' : state.workers.length}</Text>
        <SfIcon name="chevron.right" size={16} color={colors.muted} />
      </Pressable>
      {state.error ? <Text style={{ color: colors.error }}>{state.error}</Text> : null}
    </View>
  );
}
