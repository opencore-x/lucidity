import * as React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import { Host, ZStack, HStack, List, Section, Text as UIText } from '@expo/ui/swift-ui';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import {
  listStyle,
  refreshable,
  frame,
  foregroundStyle,
  padding,
  listRowInsets,
  scrollDismissesKeyboard,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { SwipeableTaskRow } from '@/components/native/SwipeableTaskRow';
import { TaskComposer } from '@/components/native/TaskComposer';
import { PillButton } from '@/components/native/PillButton';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { useTasks, useCreateTask } from '@/hooks/useTasks';
import { useProjects } from '@/hooks/useProjects';
import type { Task } from '@lucidity/shared';

const MUTED_GRAY = '#8E8E93';
const OVERDUE_RED = '#EF4444';
// Amber matches TaskRow's "Today" due-date pill.
const DUE_TODAY_AMBER = '#F59E0B';

export default function TodayScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Today');

  const {
    data: tasks = [],
    isLoading: tasksLoading,
    isError: tasksFailed,
    error: tasksError,
    refetch: refetchTasks,
  } = useTasks();
  const { isLoading: projectsLoading, refetch: refetchProjects } = useProjects();
  const createTask = useCreateTask();
  const [composing, setComposing] = React.useState(false);

  const isLoading = tasksLoading || projectsLoading;

  const todayTasks = React.useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);

    return tasks.filter((task) => {
      if (task.parentTaskId) return false;
      if (task.status === 'completed') return false;
      if (!task.dueDate) return false;
      return new Date(task.dueDate) < todayEnd;
    });
  }, [tasks]);

  const { overdueTasks, dueTodayTasks } = React.useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const overdue: Task[] = [];
    const today: Task[] = [];
    todayTasks.forEach((task) => {
      if (new Date(task.dueDate!) < todayStart) overdue.push(task);
      else today.push(task);
    });
    return { overdueTasks: overdue, dueTodayTasks: today };
  }, [todayTasks]);

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchTasks(), refetchProjects()]);
  }, [refetchTasks, refetchProjects]);

  const handleCreateTask = React.useCallback(() => setComposing(true), []);
  const handleSubmitTask = React.useCallback(
    (title: string) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      createTask.mutate({ title, dueDate: today });
    },
    [createTask]
  );

  const headerRight = React.useCallback(
    () => (
      <View style={layout.row}>
        <HeaderGlassButton systemImage="plus" onPress={handleCreateTask} />
        <UserMenu />
      </View>
    ),
    [handleCreateTask]
  );

  const renderRow = React.useCallback(
    (task: Task) => <SwipeableTaskRow key={task.id} task={task} showProject />,
    []
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Today', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{ title: 'Today', headerRight, headerTitle }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
          {/* ZStack (not VStack) so the List fills the whole Host — its dark insetGrouped
              background sits BEHIND the translucent glass composer (a VStack sibling would
              expose the bare Host background → opaque/white behind the glass). SwiftUI
              keyboard avoidance still floats the bottom-aligned composer above the keyboard. */}
          <ZStack
            alignment="bottom"
            modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
            <List
              modifiers={[
                ...(scrollModifier ? [scrollModifier] : []),
                listStyle('insetGrouped'),
                refreshable(onRefresh),
                scrollDismissesKeyboard('interactively'),
              ]}>
              {/* Check the failure BEFORE the empty case. Otherwise a dropped
                  request renders as "All caught up", which is the app telling
                  someone their work is done when the server never answered. */}
              {tasksFailed ? (
                <LoadFailed what="your tasks" error={tasksError} />
              ) : todayTasks.length === 0 ? (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED_GRAY),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 56 }),
                  ]}>
                  🎉 All caught up — nothing due today.
                </UIText>
              ) : (
                <>
                  {dueTodayTasks.length > 0 ? (
                    <Section
                      header={
                        <HStack
                          modifiers={[
                            frame({ maxWidth: Infinity, alignment: 'leading' }),
                            listRowInsets({ top: 16, leading: 0, bottom: 6, trailing: 0 }),
                          ]}>
                          <PillButton
                            label="Due Today"
                            count={dueTodayTasks.length}
                            color={DUE_TODAY_AMBER}
                            weight="semibold"
                          />
                        </HStack>
                      }>
                      {dueTodayTasks.map(renderRow)}
                    </Section>
                  ) : null}

                  {overdueTasks.length > 0 ? (
                    <Section
                      header={
                        <HStack
                          modifiers={[
                            frame({ maxWidth: Infinity, alignment: 'leading' }),
                            listRowInsets({
                              top: dueTodayTasks.length > 0 ? 0 : 16,
                              leading: 0,
                              bottom: 6,
                              trailing: 0,
                            }),
                          ]}>
                          <PillButton
                            label="Overdue"
                            count={overdueTasks.length}
                            color={OVERDUE_RED}
                            weight="semibold"
                          />
                        </HStack>
                      }>
                      {overdueTasks.map(renderRow)}
                    </Section>
                  ) : null}
                </>
              )}
              <ListBottomInset />
            </List>
            {composing ? (
              <TaskComposer
                placeholder="Add task…"
                onSubmit={handleSubmitTask}
                onClose={() => setComposing(false)}
                surface
              />
            ) : null}
          </ZStack>
      </Host>
    </>
  );
}
