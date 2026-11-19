import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { useBarReserve } from '@/components/tabbar/chrome';
import { View, ActivityIndicator, Platform, useWindowDimensions } from 'react-native';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Host,
  ZStack,
  VStack,
  HStack,
  Spacer,
  Image,
  Button,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  padding,
  listRowSeparator,
  frame,
  foregroundStyle,
  font,
  glassEffect,
  onTapGesture,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { Text } from '@/components/ui/text';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { ProjectHeaderTitle } from '@/components/native/project-header-title';
import { Monogram } from '@/components/native/Monogram';
import { useOrganizations } from '@/hooks/useOrganizations';
import { SwipeableTaskRow } from '@/components/native/SwipeableTaskRow';
import { useSubtaskProgressMap } from '@/hooks/useSubtaskProgress';
import { LoadFailed } from '@/components/native/LoadFailed';
import { TaskComposer } from '@/components/native/TaskComposer';
import { ProjectTaskList } from '@/components/native/project-task-list';
import { SegmentTab } from '@/components/native/SegmentTab';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useProject, useProjects } from '@/hooks/useProjects';
import { useTasks, useCreateTask, useReorderTasks } from '@/hooks/useTasks';
import { useQuickAddProjects } from '@/hooks/useQuickAdd';
import { draftFields, type QuickAddDraft } from '@/lib/quickAdd';
import { INBOX_PROJECT, INBOX_PROJECT_ID } from '@/utils/helpers';
import { procurementDestination } from '@/lib/teams';
import { PROCUREMENT_PROJECT_KEY, type Task } from '@lucidity/shared';
import { useCommandScreen } from '@/hooks/useCommandScreen';

const MUTED_GRAY = '#8E8E93';

// Completed history is unbounded (one project here holds 400 tasks) and every row mounts a
// SwipeableTaskRow, so the tab reveals a page at a time instead of all of it at once.
const COMPLETED_PAGE = 20;
// A fresh [] while loading retriggers activeTasks → setLocalTasks on every render.
const EMPTY_TASKS: Task[] = [];

// Visibility chip on the project page (mirrors the row badge, with a label here).
type SFSymbol = React.ComponentProps<typeof Image>['systemName'];
const VISIBILITY_CHIP: Record<string, { glyph: SFSymbol; label: string }> = {
  shared: { glyph: 'person.2.fill', label: 'Shared' },
  public: { glyph: 'globe', label: 'Public' },
};

export default function ProjectScreen() {
  const { colorScheme } = useColorScheme();
  const barReserve = useBarReserve();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const { id, quickCapture } = useLocalSearchParams<{ id: string; quickCapture?: string }>();
  // Inbox is a virtual project (no DB row): synthesize it and skip the fetch.
  const isInbox = id === INBOX_PROJECT_ID;
  const { data: fetchedProject, isLoading: fetchedProjectLoading } = useProject(isInbox ? '' : id);
  const project = isInbox ? INBOX_PROJECT : fetchedProject;
  const router = useRouter();
  const { data: orgs = [], isLoading: orgsLoading } = useOrganizations();
  const org = project?.organizationId
    ? orgs.find((o) => o.id === project.organizationId)
    : undefined;
  const projectLoading = isInbox ? false : fetchedProjectLoading;
  const { scrollModifier, progress: titleProgress } = useCollapsingTitle(project?.name ?? '');

  // Scoped to this project (or the Inbox), so the screen loads its own tasks rather than
  // the whole table and then filtering it down.
  const {
    data: allTasks = EMPTY_TASKS,
    isLoading: tasksLoading,
    isError: tasksFailed,
    error: tasksError,
    refetch: refetchTasks,
  } = useTasks({ projectId: isInbox ? null : id });
  const { refetch: refetchProjects } = useProjects();
  const createTask = useCreateTask();
  const reorderTasks = useReorderTasks();

  const subtaskProgress = useSubtaskProgressMap(allTasks);

  const rootTasks = React.useMemo(
    () =>
      allTasks.filter(
        (t) => (isInbox ? t.projectId === null : t.projectId === id) && !t.parentTaskId
      ),
    [allTasks, id, isInbox]
  );

  const activeTasks = React.useMemo(
    () => rootTasks.filter((t) => t.status !== 'completed'),
    [rootTasks]
  );
  useCommandScreen('project', project?.name, 'task', activeTasks, { projectId: isInbox ? null : id });

  const completedTasks = React.useMemo(
    () =>
      rootTasks
        .filter((t) => t.status === 'completed')
        .sort(
          (a, b) => new Date(b.completedAt ?? 0).getTime() - new Date(a.completedAt ?? 0).getTime()
        ),
    [rootTasks]
  );

  // Local order for the active list so a drag reflects immediately (useReorderTasks
  // only invalidates on settle). Re-synced when the active set changes.
  const [localTasks, setLocalTasks] = React.useState(activeTasks);
  const [selectedTab, setSelectedTab] = React.useState<'active' | 'completed'>('active');
  const [completedShown, setCompletedShown] = React.useState(COMPLETED_PAGE);
  // Quick-capture deep link (home-screen "Add Task" quick action → Inbox) opens the
  // inline composer immediately — derived from the route param at mount.
  const [composing, setComposing] = React.useState(quickCapture === 'true');

  React.useEffect(() => {
    setLocalTasks(activeTasks);
  }, [activeTasks]);

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchTasks(), refetchProjects()]);
  }, [refetchTasks, refetchProjects]);

  // Native drag-reorder (List.ForEach onMove) — mirrors SwiftUI's move index semantics.
  const onMove = React.useCallback(
    (from: number[], to: number) => {
      const next = [...localTasks];
      const src = from[0];
      const [moved] = next.splice(src, 1);
      next.splice(src < to ? to - 1 : to, 0, moved);
      setLocalTasks(next);
      reorderTasks.mutate(next.map((t) => t.id), { onError: () => setLocalTasks(localTasks) });
    },
    [localTasks, reorderTasks]
  );

  const handleCreateTask = React.useCallback(() => setComposing(true), []);
  const quickAddProjects = useQuickAddProjects();
  const handleSubmitTask = React.useCallback(
    // Inbox is the default capture location; only an explicit placement locks it. A #project
    // typed into the composer is one, so it overrides the screen's own default.
    async (title: string, draft?: QuickAddDraft) =>
      { await createTask.mutateAsync({ title, projectId: isInbox ? undefined : id, ...draftFields(draft) }); },
    [createTask, id, isInbox]
  );

  // View-access (or a public project you're not an edit-member of) → read-only: hide
  // every edit affordance. Inbox is always your own, so never read-only.
  const readOnly = !isInbox && project?.userAccess === 'view';

  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the list + composer into a readable column on a wide iPad; no-op on a phone (#303).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const procurementHref = procurementDestination(project, orgs);
  const isLoading =
    projectLoading || tasksLoading || (project?.key === PROCUREMENT_PROJECT_KEY && orgsLoading);

  // Projects, Teams, Search and older deep links all arrive here. Replace this
  // generic screen with the existing ticket UI, retaining a single Back step.
  if (procurementHref) return <Redirect href={procurementHref} />;

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: '' }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  if (!project) {
    return (
      <>
        <Stack.Screen options={{ ...LARGE_TITLE_SCREEN_OPTIONS, title: 'Not Found' }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <Text style={{ color: COLORS[scheme].mutedForeground }}>Project not found</Text>
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          ...LARGE_TITLE_SCREEN_OPTIONS,
          title: project.name,
          headerTitle: () => <ProjectHeaderTitle
            title={project.name}
            subtitle={org?.name}
            progress={titleProgress}
            onPress={isInbox ? undefined : () => router.push({ pathname: '/project/[id]/settings', params: { id } })}
          />,
          headerTintColor: project.color ?? undefined,
          unstable_headerRightItems: Platform.OS === 'ios' ? () => [
            ...(!isInbox ? [{ type: 'button' as const, label: 'Report project', icon: { type: 'sfSymbol' as const, name: 'flag' as const }, onPress: () => openContentReport('project', id) }] : []),
            ...(!readOnly ? [{
            type: 'button', label: 'Add task', icon: { type: 'sfSymbol', name: 'plus' },
            onPress: handleCreateTask,
          } as const] : [])] : undefined,
          headerRight: Platform.OS === 'ios' ? undefined : () => (
            <View style={{ flexDirection: 'row' }}>
              {!isInbox && <HeaderGlassButton systemImage="flag" accessibilityLabel="Report project" onPress={() => openContentReport('project', id)} />}
              {!readOnly && <HeaderGlassButton systemImage="plus" accessibilityLabel="Add task" onPress={handleCreateTask} />}
            </View>
          ),
        }}
      />
        <Host style={{ flex: 1, backgroundColor: COLORS[scheme].background }} colorScheme={scheme}>
          {/* ZStack (not VStack) so the List fills the whole Host — its dark insetGrouped
              background sits BEHIND the translucent glass composer (a VStack sibling would
              expose the bare Host background → opaque/white behind the glass). SwiftUI
              keyboard avoidance still floats the bottom-aligned composer above the keyboard.
              Description and filters sit above the task card. */}
          <ZStack
            alignment="bottom"
            modifiers={[
              frame({ maxWidth: Infinity, maxHeight: Infinity }),
              padding({ horizontal: gutter }),
            ]}>
            <ProjectTaskList
              key={`${id}:${selectedTab}`}
              scrollModifier={scrollModifier}
              onRefresh={onRefresh}
              onMove={!tasksFailed && selectedTab === 'active' && !readOnly ? onMove : undefined}
              tasks={tasksFailed ? [] : selectedTab === 'active' ? localTasks : completedTasks.slice(0, completedShown)}
              renderTask={(task) => (
                <SwipeableTaskRow
                  key={task.id}
                  task={task}
                  progress={subtaskProgress.get(task.id) ?? null}
                  readOnly={readOnly}
                />
              )}
              header={
                <VStack spacing={8} alignment="leading" modifiers={[listRowSeparator('hidden')]}>
                  {/* Whose project this is. Tappable, because the natural next
                      question after "this belongs to OpenCore" is "what else does?" */}
                  {org ? (
                    <HStack
                      spacing={6}
                      modifiers={[
                        contentShape(shapes.rectangle()),
                        onTapGesture(() => router.push(`/org/${org.handle}`)),
                      ]}>
                      <Monogram
                        name={org.name}
                        handle={org.handle}
                        avatarUrl={org.avatarUrl}
                        size={16}
                      />
                      <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
                        {org.name}
                      </UIText>
                    </HStack>
                  ) : null}
                  {project.description ? (
                    <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
                      {project.description}
                    </UIText>
                  ) : null}
                  {!isInbox && <Button label="Request agent help" systemImage="tray" onPress={() => router.push({ pathname: '/repository-requests', params: { project: id } })} />}
                  <HStack spacing={8}>
                    <SegmentTab
                      label="Active"
                      count={activeTasks.length}
                      selected={selectedTab === 'active'}
                      onPress={() => setSelectedTab('active')}
                      tintColor={project.color}
                    />
                    <SegmentTab
                      label="Completed"
                      count={completedTasks.length}
                      selected={selectedTab === 'completed'}
                      onPress={() => setSelectedTab('completed')}
                      tintColor={project.color}
                    />
                    <Spacer />
                    {!isInbox && VISIBILITY_CHIP[project.visibility ?? 'private'] ? (
                      <HStack
                        spacing={4}
                        modifiers={[
                          padding({ horizontal: 8, vertical: 3 }),
                          glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
                        ]}>
                        <Image
                          systemName={VISIBILITY_CHIP[project.visibility!].glyph}
                          size={11}
                          color={MUTED_GRAY}
                        />
                        <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 12 })]}>
                          {VISIBILITY_CHIP[project.visibility!].label}
                        </UIText>
                      </HStack>
                    ) : null}
                  </HStack>
                </VStack>
              }
              emptyContent={tasksFailed ? (
                <LoadFailed what="these tasks" error={tasksError} />
              ) : (
                <UIText modifiers={[
                  foregroundStyle(MUTED_GRAY),
                  frame({ maxWidth: Infinity, alignment: 'center' }),
                  padding({ vertical: 40 }),
                ]}>
                  {selectedTab === 'completed' ? 'No completed tasks' : readOnly ? 'No tasks yet.' : 'No tasks yet — tap + to add one.'}
                </UIText>
              )}
              footer={!tasksFailed && selectedTab === 'completed' && completedTasks.length > completedShown ? (
                      <HStack
                        spacing={6}
                        modifiers={[
                          contentShape(shapes.rectangle()),
                          onTapGesture(() => setCompletedShown((n) => n + COMPLETED_PAGE)),
                        ]}>
                        <UIText
                          modifiers={[
                            foregroundStyle(project.color ?? MUTED_GRAY),
                            font({ size: 15 }),
                          ]}>
                          {`Show ${Math.min(COMPLETED_PAGE, completedTasks.length - completedShown)} more`}
                        </UIText>
                        <Spacer />
                        <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
                          {`${completedTasks.length - completedShown} left`}
                        </UIText>
                      </HStack>
              ) : null}
            />
            {composing && !readOnly ? (
              <TaskComposer
                placeholder="Add task…"
                onSubmit={handleSubmitTask}
                onClose={() => setComposing(false)}
                quickAdd={{ projects: quickAddProjects }}
                surface
                bottomInset={barReserve}
              />
            ) : null}
          </ZStack>
        </Host>
    </>
  );
}
