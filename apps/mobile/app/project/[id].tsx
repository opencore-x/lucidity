import * as React from 'react';
import { View, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Host,
  ZStack,
  VStack,
  HStack,
  Spacer,
  List,
  Section,
  Image,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  padding,
  listStyle,
  listRowSeparator,
  refreshable,
  frame,
  foregroundStyle,
  font,
  glassEffect,
  scrollDismissesKeyboard,
  onTapGesture,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { Text } from '@/components/ui/text';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { Monogram } from '@/components/native/Monogram';
import { useOrganizations } from '@/hooks/useOrganizations';
import { SwipeableTaskRow } from '@/components/native/SwipeableTaskRow';
import { useSubtaskProgressMap } from '@/hooks/useSubtaskProgress';
import { LoadFailed } from '@/components/native/LoadFailed';
import { TaskComposer } from '@/components/native/TaskComposer';
import { SegmentTab } from '@/components/native/SegmentTab';
import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';
import { useProject, useProjects } from '@/hooks/useProjects';
import { useTasks, useCreateTask, useReorderTasks } from '@/hooks/useTasks';
import { useQuickAddProjects } from '@/hooks/useQuickAdd';
import { draftFields, type QuickAddDraft } from '@/lib/quickAdd';
import { useProjectSheetStore } from '@/stores/projectSheetStore';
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
  const openProjectSheet = useProjectSheetStore((s) => s.openSheet);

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
          headerTintColor: project.color ?? undefined,
          headerRight: () => (
            <View style={layout.row}>
              {/* Share is owner-only (only owners manage visibility/members) and opens
                  the same editor where the Share section lives — a clearer affordance
                  than hunting for it behind the edit pencil. */}
              {!isInbox && project.userAccess === 'owner' ? (
                <HeaderGlassButton
                  systemImage="square.and.arrow.up"
                  onPress={() => openProjectSheet(project)}
                />
              ) : null}
              {!isInbox && !readOnly ? (
                <HeaderGlassButton systemImage="pencil" onPress={() => openProjectSheet(project)} />
              ) : null}
              {!readOnly ? (
                <HeaderGlassButton systemImage="plus" onPress={handleCreateTask} />
              ) : null}
              <UserMenu />
            </View>
          ),
        }}
      />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          {/* ZStack (not VStack) so the List fills the whole Host — its dark insetGrouped
              background sits BEHIND the translucent glass composer (a VStack sibling would
              expose the bare Host background → opaque/white behind the glass). SwiftUI
              keyboard avoidance still floats the bottom-aligned composer above the keyboard.
              Description + tabs are the first, separator-less row. */}
          <ZStack
            alignment="bottom"
            modifiers={[
              frame({ maxWidth: Infinity, maxHeight: Infinity }),
              padding({ horizontal: gutter }),
            ]}>
            <List
              modifiers={[
                listStyle('insetGrouped'),
                refreshable(onRefresh),
                scrollDismissesKeyboard('interactively'),
              ]}>
              <Section>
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

                {/* A dropped request must not render as an empty project. */}
                {tasksFailed ? (
                  <LoadFailed what="these tasks" error={tasksError} />
                ) : selectedTab === 'active' ? (
                  localTasks.length === 0 ? (
                    // A brand new project used to render nothing at all here — no
                    // rows and no words, which reads as broken rather than empty.
                    <UIText
                      modifiers={[
                        foregroundStyle(MUTED_GRAY),
                        frame({ maxWidth: Infinity, alignment: 'center' }),
                        padding({ vertical: 40 }),
                      ]}>
                      {readOnly ? 'No tasks yet.' : 'No tasks yet — tap + to add one.'}
                    </UIText>
                  ) : // Drag-reorder is an edit affordance. A `List.ForEach` stays draggable
                  // even with no onMove handler (it just can't persist), so in read-only
                  // we render a plain map with no ForEach — exactly like the completed
                  // list, which has no drag.
                  readOnly ? (
                    localTasks.map((task) => (
                      <SwipeableTaskRow
                        key={task.id}
                        task={task}
                        progress={subtaskProgress.get(task.id) ?? null}
                        readOnly
                      />
                    ))
                  ) : (
                    <List.ForEach onMove={onMove}>
                      {localTasks.map((task) => (
                        <SwipeableTaskRow
                          key={task.id}
                          task={task}
                          progress={subtaskProgress.get(task.id) ?? null}
                        />
                      ))}
                    </List.ForEach>
                  )
                ) : completedTasks.length === 0 ? (
                  <UIText
                    modifiers={[
                      foregroundStyle(MUTED_GRAY),
                      frame({ maxWidth: Infinity, alignment: 'center' }),
                      padding({ vertical: 40 }),
                    ]}>
                    No completed tasks
                  </UIText>
                ) : (
                  <>
                    {completedTasks.slice(0, completedShown).map((task) => (
                      <SwipeableTaskRow
                        key={task.id}
                        task={task}
                        progress={subtaskProgress.get(task.id) ?? null}
                        readOnly={readOnly}
                      />
                    ))}
                    {completedTasks.length > completedShown ? (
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
                  </>
                )}
              </Section>
            </List>
            {composing && !readOnly ? (
              <TaskComposer
                placeholder="Add task…"
                onSubmit={handleSubmitTask}
                onClose={() => setComposing(false)}
                quickAdd={{ projects: quickAddProjects }}
                surface
              />
            ) : null}
          </ZStack>
        </Host>
      </View>
    </>
  );
}
