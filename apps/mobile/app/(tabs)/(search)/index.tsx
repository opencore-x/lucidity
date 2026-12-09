import { useBarReserve } from '@/components/tabbar/chrome';
import * as React from 'react';
import {
  View,
  ActivityIndicator,
  Alert,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type TextInputChangeEventData,
} from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import type { SearchBarCommands } from 'react-native-screens';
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
  multilineTextAlignment,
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
  listRowInsets,
  listRowBackground,
  listRowSeparator,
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
import { ListBottomInset } from '@/components/native/ListBottomInset';
import {
  JumpRowContent,
  GOALS_DESTINATION,
  squircleFootprint,
  SQUIRCLE_GAP,
  SQUIRCLE_PADDING,
  SQUIRCLE_SIZE,
  type Destination,
} from '@/components/native/deck/JumpRow';
import {
  useTasks,
  useCreateTask,
  useProjectTaskCounts,
  useTaskSearch,
} from '@/hooks/useTasks';
import { useQuickAddProjects } from '@/hooks/useQuickAdd';
import { draftFields, type QuickAddDraft } from '@/lib/quickAdd';
import { useProjects } from '@/hooks/useProjects';
import { useAllMilestones } from '@/hooks/useMilestones';
import { useGoals } from '@/hooks/useGoals';
import { useOrganizations } from '@/hooks/useOrganizations';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip } from '@/components/native/OrgChips';
import { INBOX_PROJECT_ID } from '@/utils/helpers';
import type { Task, Project } from '@lucidity/shared';
import { useCommandScreen } from '@/hooks/useCommandScreen';
import { takeTaskSearch, useTaskSearchRequest } from '@/lib/taskSearchRequest';

const MUTED_GRAY = '#8E8E93';
const ICON_BLUE = '#0A84FF';

/**
 * The side margin an `insetGrouped` List puts around its cards, measured on an iPhone 17 Pro.
 *
 * Needed because the shortcut row's scroll viewport is the card, not the screen — a `List` clamps
 * a negative `listRowInsets` back to zero, so there's no bleeding out past it. Four full-size
 * tiles overflow that width by ~20pt with nothing peeking to say the row scrolls, so the tiles
 * are sized down to fit instead.
 */
const LIST_CARD_INSET = 16;

/** How much of the next tile must show for the shortcut row to read as scrollable. */
const PEEK = 16;

// @expo/ui's SwiftUI List rebuilds its whole tree synchronously on the JS thread
// (no virtualization). Cap rendered matches so a broad query ("task") can't freeze
// the UI; the full count is still shown so nothing is silently hidden.
const MAX_RESULTS = 50;
// One page of "what you touched lately", which is all the empty-query state shows.
const RECENT_LIMIT = 20;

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

/**
 * Tasks — the search screen's second job became its first one.
 *
 * It was "Search": a bare search bar over a Recent list, reachable from a magnifying glass on
 * the bar. Two things were wrong with that. Nothing in the app said what else was task-shaped
 * (Today, Projects, Milestones and the Inbox were all behind the overflow chevron or a
 * Dashboard scroll), and there was nowhere to just write a task down — capture meant landing
 * on a list that had a composer and creating it there, which files it somewhere by accident.
 *
 * So the screen leads with the shortcut row and a capture line, and searching is what you do
 * when you already know what you're looking for. The search bar stays visible either way
 * (`hideWhenScrolling: false`) — it's still the fastest thing on the screen.
 */
export default function TasksScreen() {
  const composerBottomInset = useBarReserve();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Tasks');
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the list + composer into a readable column on a wide iPad; no-op on a phone (#304).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  // `query` holds the *committed* (debounced) search text used for filtering.
  // The native search bar is uncontrolled — it draws its own text — so we never
  // store keystrokes in React state. That keeps typing from re-rendering the
  // whole SwiftUI List on every character; state only updates after a pause.
  const [query, setQuery] = React.useState('');

  // Three scoped asks instead of the whole table: what you searched for, the recent list,
  // and the counts behind the tiles.
  const { data: searchResults = [], isLoading: searching } = useTaskSearch(query);
  const {
    data: recentTasks = [],
    isLoading: recentLoading,
    refetch: refetchRecent,
  } = useTasks({ rootOnly: true, open: true, recent: true, limit: RECENT_LIMIT });
  const { data: taskCounts, refetch: refetchCounts } = useProjectTaskCounts();

  // Midnight-anchored so the key is stable all day. Same scope the Today screen and the
  // Deck's Today card ask for, so the tile's count shares their cache entry.
  const todayEnd = React.useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return end;
  }, []);
  const { data: dueSoon = [] } = useTasks({ rootOnly: true, open: true, dueBefore: todayEnd });

  const subtaskProgress = useSubtaskProgressMap(
    React.useMemo(() => [...searchResults, ...recentTasks], [searchResults, recentTasks])
  );
  const {
    data: allProjects = [],
    isLoading: projectsLoading,
    refetch: refetchProjects,
  } = useProjects();
  const createTask = useCreateTask();

  const projects = React.useMemo(() => allProjects.filter((p) => !p.isArchived), [allProjects]);
  // Only for the Milestones tile's count. Shares the ['milestones'] cache with the Milestones
  // screen, so it's one request on a cold landing and free after that.
  const { data: milestones = [] } = useAllMilestones();
  const { data: goals } = useGoals();
  const goalCount = goals?.goals.length;
  const { data: orgs = [] } = useOrganizations();
  const isLoading = recentLoading || projectsLoading;

  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [composing, setComposing] = React.useState(false);

  React.useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  // A search asked of Fast AI. Taken only while this screen is showing, so the bar is there to
  // draw the words.
  const searchBarRef = React.useRef<SearchBarCommands>(null);
  const requestedSearch = useTaskSearchRequest((s) => s.query);
  useFocusEffect(
    React.useCallback(() => {
      if (requestedSearch === null) return;
      const words = takeTaskSearch();
      if (words === null) return;
      // Anything typed and still waiting would replace the search just asked for.
      if (debounceRef.current) clearTimeout(debounceRef.current);
      setQuery(words);
      // On a first visit to this tab the header hasn't mounted its search bar yet. The wait shares
      // the typing timer, so typing in the meantime wins.
      const show = (tries: number) => {
        if (searchBarRef.current) searchBarRef.current.setText(words);
        else if (tries > 0) debounceRef.current = setTimeout(() => show(tries - 1), 100);
      };
      show(10);
    }, [requestedSearch])
  );

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchRecent(), refetchCounts(), refetchProjects()]);
  }, [refetchRecent, refetchCounts, refetchProjects]);

  // Matching is the server's job now: title, description, task number and comment bodies,
  // which is strictly more than the client could see. Subtasks are dropped here because
  // this list only ever showed root tasks.
  const filteredTasks = React.useMemo(
    () => searchResults.filter((task) => !task.parentTaskId),
    [searchResults]
  );
  useCommandScreen('search', 'Tasks', 'task', query ? filteredTasks : recentTasks);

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

  const projectTaskCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    taskCounts?.forEach((c, projectId) => {
      if (projectId) counts.set(projectId, c.total - c.completed);
    });
    return counts;
  }, [taskCounts]);

  // Declared above `destinations`, which puts it on the leading tile — a `const` referenced before
  // its own declaration is a ReferenceError, not a hoisted binding.
  const handleCreateTask = React.useCallback(() => setComposing(true), []);

  /**
   * Capture, then the task groupings, each carrying its own count.
   *
   * Every number is the arithmetic its own destination does, so a tile can't disagree with what
   * you find when you tap it — Today is overdue plus due-today, Inbox is every open root task
   * with no project, Projects and Milestones are what those two screens list. An undated task due
   * today is therefore counted twice, which is fine and in fact true: it is both due and unfiled.
   * Excluding it from Inbox to avoid that made the tile read 20 against the Inbox screen's own
   * "Active 22", which is the mismatch that actually confuses people.
   *
   * Add task leads rather than sitting in its own row below. It's the same destination as the
   * header's +, and putting it first means the thing you came to do is the first thing under your
   * thumb instead of a full-width bar that spent a whole row saying it. Projects and Milestones
   * follow because they're where you go to work; Today and Inbox bring up the rear, since both
   * are one tap from the tab bar already.
   */
  const destinations = React.useMemo<Destination[]>(() => {
    const dueCount = dueSoon.length;
    const inbox = taskCounts?.get(null);
    const inboxCount = inbox ? inbox.total - inbox.completed : 0;

    return [
      {
        id: 'add',
        label: 'Add task',
        icon: 'plus',
        onPress: handleCreateTask,
        tint: ICON_BLUE,
      },
      // Group-qualified hrefs, not the bare `/projects` etc. Those resolve to the copies in the
      // `(projects)` and `(dashboard)` tabs, so tapping one switched tabs instead of pushing and
      // the destination had no way back — Projects worst of all, since it holds no slot on the
      // bar. The `(search)` copies are re-export files next to this one.
      {
        id: 'projects',
        label: 'Projects',
        icon: 'folder.fill',
        href: '/(tabs)/(search)/projects',
        count: projects.length,
      },
      {
        id: 'milestones',
        label: 'Milestones',
        icon: 'flag.fill',
        href: '/(tabs)/(search)/milestones',
        count: milestones.length,
      },
      { ...GOALS_DESTINATION, count: goalCount },
      {
        id: 'today',
        label: 'Today',
        icon: 'sun.max.fill',
        href: '/(tabs)/(search)/today',
        count: dueCount,
      },
      {
        id: 'inbox',
        label: 'Inbox',
        icon: 'tray.fill',
        href: `/(tabs)/(search)/project/${INBOX_PROJECT_ID}`,
        count: inboxCount,
      },
    ];
  }, [dueSoon.length, taskCounts, projects.length, milestones.length, goalCount, handleCreateTask]);

  /**
   * Shrunk just enough that the tile after the last fully-visible one peeks.
   *
   * Four Dashboard-sized tiles are 484pt against a ~370pt viewport, so they were never all going
   * to fit and the row has to scroll. The trouble is where full size lands it: three tiles end
   * 10pt short of the edge, the fourth peeks by nothing, and the row reads as "there are three
   * shortcuts" rather than "there are more". So: take the fewest tiles that can be drawn at full
   * size or under, then divide the viewport-minus-`PEEK` among them. On a phone that's three at
   * 82pt with a 16pt sliver of Milestones showing.
   */
  const tileSize = React.useMemo(() => {
    const rowWidth = windowWidth - gutter * 2 - LIST_CARD_INSET * 2;
    const fullPitch = squircleFootprint(SQUIRCLE_SIZE) + SQUIRCLE_GAP;
    // Wide enough for the lot: no peek to buy, and the row matches the Dashboard exactly.
    if (destinations.length * fullPitch - SQUIRCLE_GAP <= rowWidth) return SQUIRCLE_SIZE;

    // `ceil`, not `floor`: we want the smallest tile count whose share is *at most* full size.
    // Flooring picks the count below that, which sizes the tiles up and gets clamped back to
    // SQUIRCLE_SIZE — landing exactly on the no-peek layout this is here to avoid.
    const visible = Math.min(
      destinations.length - 1,
      Math.max(1, Math.ceil((rowWidth - PEEK) / fullPitch))
    );
    return Math.floor((rowWidth - PEEK) / visible - SQUIRCLE_GAP - SQUIRCLE_PADDING * 2);
  }, [windowWidth, gutter, destinations.length]);

  // Native iOS search bar (UISearchController) rendered in the nav area via the Stack header.
  //
  // `placement: 'stacked'` is load-bearing, not a preference. The default is `automatic`, and
  // on iOS 26 UIKit reads that as `integrated` — the field goes on the TRAILING EDGE of the nav
  // bar, where this screen's headerRight glass tray already is, so it collapses to nothing and
  // the bar looks like it has no search at all. `stacked` is the classic placement under the
  // large title.
  //
  // No autoFocus any more (it was added in 49df193 / 1b90450, when this screen was only a search
  // field). Grabbing the keyboard on appear now covers the shortcuts and the capture row — the
  // two things the screen exists to show you before you've decided to search.
  const searchBarOptions = React.useMemo(
    () => ({
      ref: searchBarRef,
      placeholder: 'Search tasks, projects, orgs',
      textColor: COLORS[scheme].foreground,
      hintTextColor: COLORS[scheme].mutedForeground,
      headerIconColor: COLORS[scheme].foreground,
      tintColor: COLORS[scheme].foreground,
      placement: 'stacked' as const,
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
    [scheme]
  );

  const quickAddProjects = useQuickAddProjects();
  const handleSubmitTask = React.useCallback(
    async (title: string, draft?: QuickAddDraft) => { await createTask.mutateAsync({ title, ...draftFields(draft) }); },
    [createTask]
  );

  // Straight from whatever you typed. The new task's title is the query, so it immediately
  // matches the filter and appears in the results underneath — no need to reach into the
  // uncontrolled search bar to clear it, and you get to see that it landed.
  const trimmedQuery = query.trim();
  const createFromQuery = React.useCallback(() => {
    if (trimmedQuery) createTask.mutate({ title: trimmedQuery }, { onError: (error) => Alert.alert('Couldn’t save task', error.message) });
  }, [createTask, trimmedQuery]);

  const headerRight = React.useCallback(
    () => (
      <View style={layout.row}>
        <HeaderGlassButton systemImage="plus" onPress={handleCreateTask} />
        <UserMenu />
      </View>
    ),
    [handleCreateTask]
  );

  const renderTaskRow = (task: Task) => (
    <SwipeableTaskRow
      key={task.id}
      task={task}
      progress={subtaskProgress.get(task.id) ?? null}
      showProject
    />
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen
          options={{ title: 'Tasks', headerRight, headerSearchBarOptions: searchBarOptions }}
        />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  const hasQuery = trimmedQuery.length > 0;
  const noResults =
    hasQuery &&
    // Matching is a round trip now, so a search still in flight must not read as
    // "nothing found" for the moment it takes to answer.
    !searching &&
    filteredTasks.length === 0 &&
    filteredProjects.length === 0 &&
    filteredOrgs.length === 0;

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Tasks',
          headerRight,
          headerSearchBarOptions: searchBarOptions,
          headerTitle,
        }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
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
                          onPress={() => router.push(`/(tabs)/(search)/project/${project.id}`)}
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
                        padding({ vertical: 32, horizontal: 24 }),
                        multilineTextAlignment('center'),
                      ]}>
                      {`No results for "${trimmedQuery}"`}
                    </UIText>
                  ) : null}

                  {/* Offered whether or not anything matched. Coming up empty is the obvious
                      moment for it, but "I searched, it exists, and I still want a second one"
                      is just as common — and a button that appears only on failure is one
                      nobody learns is there. */}
                  <Section>
                    <Button onPress={createFromQuery} modifiers={[buttonStyle('plain')]}>
                      <HStack
                        spacing={10}
                        modifiers={[
                          frame({ maxWidth: Infinity, alignment: 'leading' }),
                          contentShape(shapes.rectangle()),
                        ]}>
                        <Image systemName="plus.circle.fill" size={20} color={ICON_BLUE} />
                        <UIText modifiers={[lineLimit(1), foregroundStyle(ICON_BLUE)]}>
                          {`Create task "${trimmedQuery}"`}
                        </UIText>
                        <Spacer />
                      </HStack>
                    </Button>
                  </Section>
                </>
              ) : (
                <>
                  {/* The shortcut row, as a transparent full-bleed list row rather than its own
                      Host — the tiles are the same SwiftUI squircles the Dashboard draws, so the
                      two screens read as one app, and they scroll with the results instead of
                      pinning above them. */}
                  <Section
                    modifiers={[
                      listRowInsets({ top: 4, leading: 0, bottom: 0, trailing: 0 }),
                      listRowBackground('#00000000'),
                      listRowSeparator('hidden'),
                    ]}>
                    <JumpRowContent
                      surface="grouped"
                      inset={0}
                      destinations={destinations}
                      tileSize={tileSize}
                    />
                  </Section>

                  {/* Capture used to be a full-width "Add a task…" bar of its own here. It's the
                      leading tile in the row above now — same action, a row of vertical space
                      back, and it sits where the thumb already is. A task made this way has no
                      project and no date, which is exactly right for a thought you haven't
                      decided about yet: it lands in the Inbox tile, whose count is then the
                      reminder to file it. */}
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
