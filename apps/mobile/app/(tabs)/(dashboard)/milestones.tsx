import { useBarReserve } from '@/components/tabbar/chrome';
import * as React from 'react';
import { View, ActivityIndicator, Alert, ActionSheetIOS, Platform, useWindowDimensions } from 'react-native';
import { MenuView } from '@expo/ui/community/menu';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  ZStack,
  List,
  Section,
  ScrollView,
  HStack,
  Button,
  SwipeActions,
  Text as UIText,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  refreshable,
  frame,
  foregroundStyle,
  listRowSeparator,
  listRowBackground,
  listRowInsets,
  buttonStyle,
  controlSize,
  padding,
  scrollDismissesKeyboard,
  scrollIndicators,
  scrollPosition,
  scrollTargetLayout,
  id as scrollTargetId,
  font,
} from '@/lib/ui/modifiers';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useQueryClient } from '@tanstack/react-query';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { MilestoneRow } from '@/components/native/MilestoneRow';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { TaskComposer } from '@/components/native/TaskComposer';
import { useProjects } from '@/hooks/useProjects';
import { useAllMilestones, useCreateMilestone } from '@/hooks/useMilestones';
import { useUndoableDeleteMilestone } from '@/hooks/useUndoableDeleteMilestone';
import { useMilestoneFilterStore } from '@/stores/milestoneFilterStore';
import { useCommandScreen } from '@/hooks/useCommandScreen';

const MUTED_GRAY = '#8E8E93';

export default function MilestonesScreen() {
  const composerBottomInset = useBarReserve();
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const {
    data: allProjects = [],
    isLoading: projectsLoading,
    refetch: refetchProjects,
  } = useProjects();
  const {
    data: milestones = [],
    isLoading: milestonesLoading,
    refetch: refetchMilestones,
  } = useAllMilestones();
  const createMilestone = useCreateMilestone();
  const { deleteMilestone } = useUndoableDeleteMilestone();
  const queryClient = useQueryClient();

  const projects = React.useMemo(() => allProjects.filter((p) => !p.isArchived), [allProjects]);
  const isLoading = projectsLoading || milestonesLoading;

  // Persisted across sessions so reopening Milestones restores the last project filter.
  const selectedProjectId = useMilestoneFilterStore((s) => s.selectedProjectId);
  const setSelectedProjectId = useMilestoneFilterStore((s) => s.setSelectedProjectId);
  // The composer for naming a new milestone; pendingProjectId is the project it lands in.
  const [pendingProjectId, setPendingProjectId] = React.useState<string | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the list + composer into a readable column on a wide iPad; no-op on a phone (#304).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const projectsWithMilestones = React.useMemo(() => {
    const projectIds = new Set(milestones.map((m) => m.projectId));
    return projects.filter((p) => projectIds.has(p.id));
  }, [milestones, projects]);

  // Fall back to "All" if the remembered project no longer has a filter pill (deleted or
  // its milestones are gone) — keeps the highlight + filter consistent without clearing
  // the saved choice, so it re-applies if that project regains milestones.
  const effectiveProjectId =
    selectedProjectId && projectsWithMilestones.some((p) => p.id === selectedProjectId)
      ? selectedProjectId
      : null;

  const filteredMilestones = React.useMemo(
    () =>
      effectiveProjectId
        ? milestones.filter((m) => m.projectId === effectiveProjectId)
        : milestones,
    [milestones, effectiveProjectId]
  );
  useCommandScreen('milestones', 'Milestones', 'milestone', filteredMilestones);

  // Scroll the selected filter pill into view so a persisted selection isn't left clipped
  // at the right edge when the screen opens. ('all' is the leftmost pill's id.)
  // The native large title can't collapse over a SwiftUI List, so the heading is a list row and
  // the inline title cross-fades in as it scrolls off (#190).
  const { scrollModifier, headerTitle } = useCollapsingTitle('Milestones');

  const tabScrollState = useNativeState<string | null>(null);
  const revealedSelectedPill = React.useRef(false);
  React.useEffect(() => {
    const target = effectiveProjectId ?? 'all';
    // Immediate write: this is the one that matters when you tap a pill, since the strip is
    // already laid out by then.
    tabScrollState.value = target;

    // On a cold open it isn't. The pills have no layout when this effect first runs, so SwiftUI
    // drops the write above and then settles the binding on whichever pill sits at the centre
    // anchor — which is how a persisted selection ends up clipped at the edge (#200). Re-assert
    // once, after the strip has had a chance to lay out. The null first is what makes it a real
    // change: `scrollPosition` only scrolls when the bound value actually differs, so re-writing
    // `target` over a binding that already settled there would be a no-op.
    if (revealedSelectedPill.current || projectsWithMilestones.length === 0) return;
    revealedSelectedPill.current = true;
    const t = setTimeout(() => {
      tabScrollState.value = null;
      requestAnimationFrame(() => {
        tabScrollState.value = target;
      });
    }, 150);
    return () => clearTimeout(t);
  }, [effectiveProjectId, projectsWithMilestones.length, tabScrollState]);

  const onRefresh = React.useCallback(async () => {
    queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    await Promise.all([refetchProjects(), refetchMilestones()]);
  }, [refetchProjects, refetchMilestones, queryClient]);

  // + → choose the target project (skip the picker when a filter is active or there's
  // only one), then open the composer to name the milestone.
  const handleCreateMilestone = React.useCallback(() => {
    if (projects.length === 0) {
      Alert.alert('No Projects', 'Create a project first to add milestones.');
      return;
    }
    if (effectiveProjectId) {
      setPendingProjectId(effectiveProjectId);
      return;
    }
    if (projects.length === 1) {
      setPendingProjectId(projects[0].id);
      return;
    }
    const options = [...projects.map((p) => p.name), 'Cancel'];
    ActionSheetIOS.showActionSheetWithOptions(
      { options, cancelButtonIndex: options.length - 1, title: 'Select a project' },
      (index) => {
        if (index < projects.length) setPendingProjectId(projects[index].id);
      }
    );
  }, [projects, effectiveProjectId]);

  const handleSubmitMilestone = React.useCallback(
    async (name: string) => {
      if (!pendingProjectId) throw new Error('Choose a project first.');
      await createMilestone.mutateAsync({ projectId: pendingProjectId, name });
    },
    [createMilestone, pendingProjectId]
  );

  const headerRight = React.useCallback(
    () => (
      <View style={layout.row}>
        {Platform.OS === 'android' && !effectiveProjectId && projects.length > 1 ? (
          <MenuView
            actions={projects.map((project) => ({ id: project.id, title: project.name }))}
            onPressAction={({ nativeEvent }) => setPendingProjectId(nativeEvent.event)}>
            <View pointerEvents="none">
              <HeaderGlassButton systemImage="plus" accessibilityLabel="Add milestone to a project" onPress={handleCreateMilestone} />
            </View>
          </MenuView>
        ) : <HeaderGlassButton systemImage="plus" accessibilityLabel="Add milestone" onPress={handleCreateMilestone} />}
        <UserMenu />
      </View>
    ),
    [handleCreateMilestone, effectiveProjectId, projects]
  );

  const filterButton = (id: string | null, label: string) => (
    <Button
      key={id ?? 'all'}
      label={label}
      onPress={() => setSelectedProjectId(id)}
      modifiers={[
        controlSize('small'),
        buttonStyle(effectiveProjectId === id ? 'glassProminent' : 'glass'),
        font({ size: 14 }),
        scrollTargetId(id ?? 'all'),
      ]}
    />
  );

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Milestones', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Milestones',
          headerRight,
          headerTitle,
          // No headerBlurEffect override on purpose. The bar stays transparent, so rows pass
          // behind the inline title without a backdrop. A UIBlurEffect material would cover them,
          // but naming one opts the bar out of iOS 26's Liquid Glass and leaves it looking like a
          // pre-26 app — see the `isIOS26 ? undefined` in lib/headerConfig.ts, which is there for
          // exactly this reason.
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
              {/* The rows live in their own Section so the inset card's rounded corners belong to
                  the content. Left loose in the list, the heading above and the bottom inset below
                  are the section's first and last rows, and being transparent spacers they take
                  the rounding with them — which is how the card ended up square top and bottom. */}
              {projectsWithMilestones.length > 1 ? (
                <Section modifiers={[
                  listRowBackground('#00000000'),
                  listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
                  listRowSeparator('hidden'),
                ]}>
                <ScrollView
                  axes="horizontal"
                  modifiers={[
                    listRowSeparator('hidden'),
                    scrollIndicators('hidden'),
                    scrollPosition(tabScrollState, { anchor: 'center' }),
                  ]}>
                  {/* Inner padding gives the glass pills room to "lift" on press without the
                      ScrollView clipping the expanded edges (top/bottom + first/last). */}
                  <HStack
                    spacing={8}
                    modifiers={[scrollTargetLayout(), padding({ vertical: 8, horizontal: 4 })]}>
                    {filterButton(null, 'All')}
                    {projectsWithMilestones.map((p) => filterButton(p.id, p.name))}
                  </HStack>
                </ScrollView>
                </Section>
              ) : null}
              <Section>
              {filteredMilestones.length === 0 ? (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED_GRAY),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 48 }),
                  ]}>
                  No milestones yet
                </UIText>
              ) : (
                filteredMilestones.map((milestone) => (
                  <SwipeActions key={milestone.id}>
                    <MilestoneRow
                      milestone={milestone}
                      projectName={projects.find((p) => p.id === milestone.projectId)?.name}
                      onOpen={() => router.push(`/milestone/${milestone.id}`)}
                    />
                    <SwipeActions.Actions edge="trailing">
                      <Button
                        label="Delete"
                        systemImage="trash"
                        role="destructive"
                        onPress={() => deleteMilestone(milestone.id)}
                      />
                    </SwipeActions.Actions>
                  </SwipeActions>
                ))
              )}
              </Section>
              <ListBottomInset />
            </List>

            {pendingProjectId ? (
              <TaskComposer
                bottomInset={composerBottomInset}
                placeholder="Milestone name…"
                onSubmit={handleSubmitMilestone}
                onClose={() => setPendingProjectId(null)}
              />
            ) : null}
          </ZStack>
      </Host>
    </>
  );
}
