import { Stack } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useAutomationColors } from '@/components/automations/controls';
import { useBarReserve } from '@/components/tabbar/chrome';
import { useArchivedWorktreeBrowser } from './use-archived-worktree-browser';

export default function ArchivedWorktreesScreen() {
  const state = useArchivedWorktreeBrowser();
  const colors = useAutomationColors();
  const bottom = useBarReserve();
  return (
    <>
      <Stack.Screen
        options={{ title: 'Archived worktrees', headerSearchBarOptions: state.searchBarOptions }}
      />
      <FlatList
        data={state.workers}
        keyExtractor={(worker) => worker.workerId}
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          padding: 16,
          paddingBottom: bottom + 24,
          maxWidth: 700,
          width: '100%',
          alignSelf: 'center',
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshing={state.loading}
        onRefresh={state.connected && !state.busy ? state.refresh : undefined}
        ListHeaderComponent={
          <View style={{ gap: 8, paddingBottom: 16 }}>
            <Text style={{ color: colors.muted }}>{state.summary}</Text>
            {state.error || state.actionError ? (
              <Text style={{ color: colors.error }}>{state.error || state.actionError}</Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          !state.loading && !state.error ? (
            <Text style={{ color: colors.muted }}>{state.empty}</Text>
          ) : null
        }
        renderItem={({ item: worker }) => (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 10,
              borderBottomWidth: 0.5,
              borderBottomColor: colors.border,
            }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text
                numberOfLines={1}
                style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>
                {worker.title}
              </Text>
              {worker.branch ? (
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                  {worker.branch}
                </Text>
              ) : null}
            </View>
            {state.canDelete ? (
              <Pressable
                onPress={() => void state.remove(worker.workerId)}
                accessibilityRole="button"
                accessibilityLabel={`${state.deletingId === worker.workerId ? 'Deleting' : 'Delete'} ${worker.title}, ${worker.branch ?? 'worktree'}`}
                disabled={!state.connected || state.busy}
                style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                {state.deletingId === worker.workerId ? (
                  <ActivityIndicator color={colors.error} />
                ) : (
                  <SfIcon
                    name="trash"
                    size={20}
                    color={state.connected && !state.busy ? colors.error : colors.muted}
                  />
                )}
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void state.restore(worker.workerId)}
              accessibilityRole="button"
              accessibilityLabel={`${state.restoringId === worker.workerId ? 'Restoring' : 'Restore'} ${worker.title}, ${worker.branch ?? 'worktree'}`}
              disabled={!state.connected || state.busy}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
              {state.restoringId === worker.workerId ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <SfIcon
                  name="arrow.uturn.backward"
                  size={20}
                  color={state.connected && !state.busy ? colors.accent : colors.muted}
                />
              )}
            </Pressable>
          </View>
        )}
      />
    </>
  );
}
