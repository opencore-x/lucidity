import { useBarReserve } from '@/components/tabbar/chrome';
import * as React from 'react';
import { View, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Stack } from 'expo-router';
import { Host, ZStack, HStack, List, Section, Text as UIText } from '@expo/ui/swift-ui';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import {
  multilineTextAlignment,
  listStyle,
  refreshable,
  frame,
  foregroundStyle,
  padding,
  listRowInsets,
  listRowBackground,
  listRowSeparator,
  scrollDismissesKeyboard,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { SwipeableTaskRow } from '@/components/native/SwipeableTaskRow';
import { useSubtaskProgressMap } from '@/hooks/useSubtaskProgress';
import { TaskComposer } from '@/components/native/TaskComposer';
import { PillButton } from '@/components/native/PillButton';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { useTasks, useCreateTask } from '@/hooks/useTasks';
import { useQuickAddProjects } from '@/hooks/useQuickAdd';
import { draftFields, type QuickAddDraft } from '@/lib/quickAdd';
import { useProjects } from '@/hooks/useProjects';
import type { Task } from '@lucidity/shared';
import { useCommandScreen } from '@/hooks/useCommandScreen';

const MUTED_GRAY = '#8E8E93';
const OVERDUE_RED = '#EF4444';
// Amber matches TaskRow's "Today" due-date pill.
const DUE_TODAY_AMBER = '#F59E0B';

export default function DueTasksScreen() {
  const composerBottomInset = useBarReserve();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Due today');

  // A horizon, not a second screen. "This week" is the same list read further
  // ahead, so it's a filter here rather than a Week tab competing for a nav slot
  // the bar hasn't got — and Projects is already hidden behind the chevron.
  const [horizon, setHorizon] = React.useState<'today' | 'week'>('today');

  // Midnight-anchored so it's the same value all day, which keeps the query key stable
  // rather than minting a new cache entry on every render.
  const horizonEnd = React.useMemo(() => {
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    end.setDate(end.getDate() + (horizon === 'week' ? 7 : 1));
    return end;
  }, [horizon]);

  // Overdue has no lower bound, so the scope is "open root tasks due before the horizon".
  // The bucketing below still runs; the server just stops sending the other 600 rows.
  const {
    data: tasks = [],
    isLoading: tasksLoading,
    isError: tasksFailed,
    error: tasksError,
    refetch: refetchTasks,
  } = useTasks({ rootOnly: true, open: true, dueBefore: horizonEnd });
  const { isLoading: projectsLoading, refetch: refetchProjects } = useProjects();
  const createTask = useCreateTask();
  const [composing, setComposing] = React.useState(false);
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the list + composer into a readable column on a wide iPad; no-op on a phone (#304).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const isLoading = tasksLoading || projectsLoading;

  const subtaskProgress = useSubtaskProgressMap(tasks);

  const { overdueTasks, dueTodayTasks, laterTasks } = React.useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);

    const overdue: Task[] = [];
    const today: Task[] = [];
    const later: Task[] = [];

    for (const task of tasks) {
      if (task.parentTaskId) continue;
      if (task.status === 'completed') continue;
      // Undated tasks live in Inbox and stay there. "Today" means due today; a
      // task with no date isn't due, so it isn't here.
      if (!task.dueDate) continue;
      const due = new Date(task.dueDate);
      if (due >= horizonEnd) continue;
      if (due < todayStart) overdue.push(task);
      else if (due < todayEnd) today.push(task);
      else later.push(task);
    }

    later.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());
    return { overdueTasks: overdue, dueTodayTasks: today, laterTasks: later };
  }, [tasks, horizonEnd]);

  const todayTasks = React.useMemo(
    () => [...overdueTasks, ...dueTodayTasks, ...laterTasks],
    [overdueTasks, dueTodayTasks, laterTasks],
  );
  useCommandScreen('today', 'Due today', 'task', todayTasks);

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchTasks(), refetchProjects()]);
  }, [refetchTasks, refetchProjects]);

  const selectToday = React.useCallback(() => setHorizon('today'), []);
  const selectWeek = React.useCallback(() => setHorizon('week'), []);

  const handleCreateTask = React.useCallback(() => setComposing(true), []);
  const quickAddProjects = useQuickAddProjects();
  const handleSubmitTask = React.useCallback(
    async (title: string, draft?: QuickAddDraft) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      // A kept-as-text phrase still leaves the screen's own "due today" in place.
      await createTask.mutateAsync({ title, ...draftFields(draft), dueDate: draft?.dueDate ?? today });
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
    (task: Task) => (
      <SwipeableTaskRow
        key={task.id}
        task={task}
        progress={subtaskProgress.get(task.id) ?? null}
        showProject
      />
    ),
    [subtaskProgress]
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Due today', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{ title: 'Due today', headerRight, headerTitle }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
          {/* ZStack (not VStack) so the List fills the whole Host — its dark insetGrouped
              background sits BEHIND the translucent glass composer (a VStack sibling would
              expose the bare Host background → opaque/white behind the glass). SwiftUI
              keyboard avoidance still floats the bottom-aligned composer above the keyboard. */}
          <ZStack
            alignment="bottom"
            modifiers={[
              frame({ maxWidth: Infinity, maxHeight: Infinity }),
              padding({ horizontal: gutter }),
            ]}>
            <List
              modifiers={[
                ...(scrollModifier ? [scrollModifier] : []),
                listStyle('insetGrouped'),
                refreshable(onRefresh),
                scrollDismissesKeyboard('interactively'),
              ]}>
              {/* Pills, not a segmented Picker: a segmented control takes focus on
                  appear and SwiftUI scrolls it into view, which collapses the native
                  large title before the screen has been touched — you arrive already
                  scrolled. Pills also match the section headers below. */}
              <Section
                modifiers={[
                  listRowInsets({ top: 12, leading: 0, bottom: 0, trailing: 0 }),
                  listRowBackground('#00000000'),
                  listRowSeparator('hidden'),
                ]}>
                <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                  <PillButton
                    label="Today"
                    color={horizon === 'today' ? COLORS[scheme].foreground : MUTED_GRAY}
                    weight={horizon === 'today' ? 'semibold' : 'regular'}
                    onPress={selectToday}
                  />
                  <PillButton
                    label="This week"
                    color={horizon === 'week' ? COLORS[scheme].foreground : MUTED_GRAY}
                    weight={horizon === 'week' ? 'semibold' : 'regular'}
                    onPress={selectWeek}
                  />
                </HStack>
              </Section>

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
                    padding({ vertical: 56, horizontal: 24 }),
                    multilineTextAlignment('center'),
                  ]}>
                  {horizon === 'week'
                    ? '🎉 All caught up — nothing due this week.'
                    : '🎉 All caught up — nothing due today.'}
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

                  {laterTasks.length > 0 ? (
                    <Section
                      header={
                        <HStack
                          modifiers={[
                            frame({ maxWidth: Infinity, alignment: 'leading' }),
                            listRowInsets({ top: 0, leading: 0, bottom: 6, trailing: 0 }),
                          ]}>
                          <PillButton
                            label="Later this week"
                            count={laterTasks.length}
                            color={MUTED_GRAY}
                            weight="semibold"
                          />
                        </HStack>
                      }>
                      {laterTasks.map(renderRow)}
                    </Section>
                  ) : null}
                </>
              )}
              <ListBottomInset />
            </List>
            {composing ? (
              <TaskComposer
                bottomInset={composerBottomInset}
                placeholder="Add task…"
                onSubmit={handleSubmitTask}
                onClose={() => setComposing(false)}
                quickAdd={{ projects: quickAddProjects }}
                surface
              />
            ) : null}
          </ZStack>
      </Host>
    </>
  );
}
