import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery } from '@tanstack/react-query';
import { TaskShareTargetSchema } from '@lucidity/shared';
import { tasksApi } from '@/api/tasks';
import { ApiError } from '@/api/client';
import { useSheetStore } from '@/stores/sheetStore';
import { usePendingTaskShareStore } from '@/stores/pendingTaskShareStore';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

export default function SharedTaskScreen() {
  const params = useLocalSearchParams<{ id: string; commentId?: string }>();
  const parsed = TaskShareTargetSchema.safeParse({ taskId: params.id, commentId: params.commentId });
  const taskId = parsed.success ? parsed.data.taskId : null;
  const commentId = parsed.success ? parsed.data.commentId : undefined;
  const { isSignedIn, userId } = useAuth();
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const hydrated = usePendingTaskShareStore((state) => state.hasHydrated);
  const opened = React.useRef<string | null>(null);
  const task = useQuery({
    queryKey: ['shared-task', userId, taskId],
    queryFn: () => tasksApi.get(taskId!),
    enabled: !!isSignedIn && !!taskId,
    retry: false,
    staleTime: 0,
  });
  React.useEffect(() => {
    if (!isSignedIn || !hydrated) return;
    const pending = usePendingTaskShareStore.getState();
    if (pending.target?.taskId === taskId && pending.target.commentId === commentId) pending.setTarget(null);
  }, [isSignedIn, hydrated, taskId, commentId]);
  React.useEffect(() => {
    const key = `${userId}:${taskId}:${commentId ?? ''}`;
    if (!isSignedIn || !task.isSuccess || task.isFetching || opened.current === key) return;
    opened.current = key;
    useSheetStore.getState().openSheet(task.data, undefined, commentId);
  }, [isSignedIn, userId, taskId, commentId, task.isSuccess, task.isFetching, task.data]);

  const button = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: colors.foreground, fontSize: 17, fontFamily: FONTS.semibold }}>{label}</Text>
    </Pressable>
  );
  const unavailable = task.error instanceof ApiError && [403, 404, 410].includes(task.error.status);
  return <View style={{ flex: 1, backgroundColor: colors.background, padding: 24, gap: 12, justifyContent: 'center' }}>
    <Stack.Screen options={{ title: commentId ? 'Shared comment' : 'Shared task', headerBackButtonDisplayMode: 'minimal' }} />
    <Text style={{ color: colors.foreground, fontSize: 18, fontFamily: FONTS.regular }}>
      {!taskId ? 'This Lucidity link is invalid.'
        : !isSignedIn ? 'Sign in to open this task.'
        : unavailable ? 'This task was deleted or your account does not have access.'
        : task.isError ? 'Could not load this task. Check your connection and try again.'
        : task.data?.title ?? 'Opening task…'}
    </Text>
    {taskId && !isSignedIn ? button('Sign in', () => {
      usePendingTaskShareStore.getState().setTarget({ taskId, commentId });
      router.push('/(auth)/sign-in');
    }) : null}
    {isSignedIn && taskId && task.isPending ? <ActivityIndicator accessibilityLabel="Loading shared task" /> : null}
    {task.isError && !unavailable ? button('Retry', () => void task.refetch()) : null}
    {isSignedIn && task.isSuccess ? button(commentId ? 'Open comment' : 'Open task', () => useSheetStore.getState().openSheet(task.data, undefined, commentId)) : null}
    {button(isSignedIn ? 'Go to Lucidity' : 'Cancel', () => {
      usePendingTaskShareStore.getState().setTarget(null);
      router.replace(isSignedIn ? '/(tabs)/(dashboard)' : '/(auth)/sign-in');
    })}
  </View>;
}
