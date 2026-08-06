import * as React from 'react';
import {
  View,
  ActivityIndicator,
  type NativeSyntheticEvent,
  type TextInputChangeEventData,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  ZStack,
  List,
  Section,
  HStack,
  Image,
  Text as UIText,
  Button,
  Spacer,
} from '@expo/ui/swift-ui';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import {
  listStyle,
  refreshable,
  frame,
  foregroundStyle,
  font,
  contentShape,
  shapes,
  onTapGesture,
  lineLimit,
  scrollDismissesKeyboard,
  padding,
  buttonStyle,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { SwipeableTaskRow } from '@/components/native/SwipeableTaskRow';
import { TaskComposer } from '@/components/native/TaskComposer';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { useTasks, useCreateTask } from '@/hooks/useTasks';
import { useProjects } from '@/hooks/useProjects';
import { useOrganizations } from '@/hooks/useOrganizations';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip } from '@/components/native/OrgChips';
import type { Task, Project } from '@lucidity/shared';

const MUTED_GRAY = '#8E8E93';

// @expo/ui's SwiftUI List rebuilds its whole tree synchronously on the JS thread
// (no virtualization). Cap rendered matches so a broad query ("task") can't freeze
// the UI; the full count is still shown so nothing is silently hidden.
const MAX_RESULTS = 50;

/** A native search result row for a matching project (dot + name + task count). */
function ProjectResultRow({
  project,
  taskCount,
  onPress,
}: {
  project: Project;
  taskCount: number;
  onPress: () => void;
}) {
  return (
    <HStack spacing={10} modifiers={[contentShape(shapes.rectangle()), onTapGesture(onPress)]}>
      <Image
        key={project.color ?? 'none'}
        systemName="circle.fill"
        size={12}
        color={project.color ?? MUTED_GRAY}
      />
      <UIText modifiers={[lineLimit(1), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        {project.name}
      </UIText>
      <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
        {`${taskCount} tasks`}
      </UIText>
      <Image systemName="chevron.right" size={12} color={MUTED_GRAY} />
    </HStack>
  );
}

export default function SearchScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Search');
  const router = useRouter();

  const { data: tasks = [], isLoading: tasksLoading, refetch: refetchTasks } = useTasks();
  const {
    data: allProjects = [],
    isLoading: projectsLoading,
    refetch: refetchProjects,
  } = useProjects();
  const createTask = useCreateTask();

  const projects = React.useMemo(() => allProjects.filter((p) => !p.isArchived), [allProjects]);
  const { data: orgs = [] } = useOrganizations();
  const isLoading = tasksLoading || projectsLoading;

  // `query` holds the *committed* (debounced) search text used for filtering.
  // The native search bar is uncontrolled — it draws its own text — so we never
  // store keystrokes in React state. That keeps typing from re-rendering the
  // whole SwiftUI List on every character; state only updates after a pause.
  const [query, setQuery] = React.useState('');
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [composing, setComposing] = React.useState(false);

  React.useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchTasks(), refetchProjects()]);
  }, [refetchTasks, refetchProjects]);

  const filteredTasks = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return tasks.filter(
      (task) =>
        !task.parentTaskId &&
        (task.title.toLowerCase().includes(q) ||
          (task.description?.toLowerCase().includes(q) ?? false) ||
          (task.taskNumber != null && String(task.taskNumber).includes(q)))
    );
  }, [tasks, query]);

  /**
   * Organizations you belong to, matched on name or handle.
   *
   * Only yours — searching shouldn't be a way to enumerate every org on
   * Lucidity. Someone looking for one they're not in has its handle, and
   * /org/<handle> is the route for that.
   */
  const filteredOrgs = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return orgs.filter(
      (o) => o.name.toLowerCase().includes(q) || o.handle.toLowerCase().includes(q)
    );
  }, [orgs, query]);

  const filteredProjects = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, query]);

  const recentTasks = React.useMemo(
    () =>
      tasks
        .filter((t) => !t.parentTaskId && t.status !== 'completed')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 20),
    [tasks]
  );

  const projectTaskCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    tasks.forEach((t) => {
      if (t.projectId && !t.parentTaskId && t.status !== 'completed') {
        counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1);
      }
    });
    return counts;
  }, [tasks]);

  // Native iOS search bar (UISearchController) rendered in the nav area via the Stack
  // header. autoFocus makes iOS focus it and open the keyboard when the screen appears —
  // reliable where a custom TextField in a List under a native search-role tab was not.
  const searchBarOptions = React.useMemo(
    () => ({
      placeholder: 'search',
      autoFocus: true,
      hideWhenScrolling: false,
      onChangeText: (e: NativeSyntheticEvent<TextInputChangeEventData>) => {
        const text = e.nativeEvent.text;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => setQuery(text), 500);
      },
      onCancelButtonPress: () => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        setQuery('');
      },
    }),
    []
  );

  const handleCreateTask = React.useCallback(() => setComposing(true), []);
  const handleSubmitTask = React.useCallback(
    (title: string) => createTask.mutate({ title }),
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

  const renderTaskRow = (task: Task) => <SwipeableTaskRow key={task.id} task={task} showProject />;

  if (isLoading) {
    return (
      <>
        <Stack.Screen
          options={{ title: 'Search', headerRight, headerSearchBarOptions: searchBarOptions }}
        />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  const hasQuery = query.trim().length > 0;
  const noResults =
    hasQuery &&
    filteredTasks.length === 0 &&
    filteredProjects.length === 0 &&
    filteredOrgs.length === 0;

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Search',
          headerRight,
          headerSearchBarOptions: searchBarOptions,
          headerTitle,
        }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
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
              {hasQuery ? (
                <>
                  {filteredOrgs.length > 0 ? (
                    <Section title={`Organizations (${filteredOrgs.length})`}>
                      {filteredOrgs.map((org) => (
                        <Button
                          key={org.id}
                          onPress={() => router.push(`/org/${org.handle}`)}
                          modifiers={[buttonStyle('plain')]}>
                          <HStack
                            spacing={12}
                            modifiers={[contentShape(shapes.rectangle())]}>
                            <Monogram
                              name={org.name}
                              handle={org.handle}
                              avatarUrl={org.avatarUrl}
                              size={28}
                            />
                            <UIText>{org.name}</UIText>
                            <Spacer />
                            {org.viewerRole ? <OrgRoleChip role={org.viewerRole} /> : null}
                          </HStack>
                        </Button>
                      ))}
                    </Section>
                  ) : null}

                  {filteredProjects.length > 0 ? (
                    <Section title={`Projects (${filteredProjects.length})`}>
                      {filteredProjects.map((project) => (
                        <ProjectResultRow
                          key={project.id}
                          project={project}
                          taskCount={projectTaskCounts.get(project.id) ?? 0}
                          onPress={() => router.push(`/project/${project.id}`)}
                        />
                      ))}
                    </Section>
                  ) : null}

                  {filteredTasks.length > 0 ? (
                    <Section title={`Tasks (${filteredTasks.length})`}>
                      {filteredTasks.slice(0, MAX_RESULTS).map(renderTaskRow)}
                      {filteredTasks.length > MAX_RESULTS ? (
                        <UIText
                          modifiers={[
                            foregroundStyle(MUTED_GRAY),
                            font({ size: 13 }),
                            frame({ maxWidth: Infinity, alignment: 'center' }),
                            padding({ vertical: 8 }),
                          ]}>
                          {`Showing first ${MAX_RESULTS} of ${filteredTasks.length} — refine your search`}
                        </UIText>
                      ) : null}
                    </Section>
                  ) : null}

                  {noResults ? (
                    <UIText
                      modifiers={[
                        foregroundStyle(MUTED_GRAY),
                        frame({ maxWidth: Infinity, alignment: 'center' }),
                        padding({ vertical: 48 }),
                      ]}>
                      {`No results for "${query.trim()}"`}
                    </UIText>
                  ) : null}
                </>
              ) : (
                <Section title="Recent">
                  {recentTasks.length > 0 ? (
                    recentTasks.map(renderTaskRow)
                  ) : (
                    <UIText
                      modifiers={[
                        foregroundStyle(MUTED_GRAY),
                        frame({ maxWidth: Infinity, alignment: 'center' }),
                        padding({ vertical: 48 }),
                      ]}>
                      No tasks yet
                    </UIText>
                  )}
                </Section>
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
