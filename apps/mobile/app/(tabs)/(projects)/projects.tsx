import { useBarReserve } from '@/components/tabbar/chrome';
import { UserMenu } from '@/components/user-menu';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { TaskComposer } from '@/components/native/TaskComposer';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import * as React from 'react';
import { View, ActivityIndicator, Alert, useWindowDimensions } from 'react-native';
import { Stack, useRouter, useLocalSearchParams, useSegments } from 'expo-router';
import {
  Host,
  ZStack,
  List,
  Section,
  HStack,
  Text,
  Image,
  Spacer,
  SwipeActions,
  Button,
} from '@expo/ui/swift-ui';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import {
  padding,
  listStyle,
  onTapGesture,
  contentShape,
  shapes,
  foregroundStyle,
  refreshable,
  tint,
  frame,
  scrollDismissesKeyboard,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useProjectTaskCounts } from '@/hooks/useTasks';
import { useProjects, useDeleteProject } from '@/hooks/useProjects';
import { useProjectCapture } from '@/hooks/useProjectCapture';
import { ProjectCaptureStatus } from '@/components/ProjectSheet/ProjectCaptureStatus';
import { projectCaptureStatus } from '@/lib/project-capture-status';
import type { ProjectCapture } from '@/lib/project-capture';
import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { useOrganizations, useDiscoverableOrganizations } from '@/hooks/useOrganizations';
import { DiscoverOrgRow, useJoinDiscoverable } from '@/components/native/DiscoverOrg';
import { useOrgDiscoveryStore } from '@/stores/orgDiscoveryStore';
import { useProjectSheetStore } from '@/stores/projectSheetStore';
import { INBOX_PROJECT, INBOX_PROJECT_ID } from '@/utils/helpers';
import type { Project } from '@lucidity/shared';
import { useCommandScreen } from '@/hooks/useCommandScreen';

// Secondary gray for the trailing count + the Inbox/no-color dot (systemGray).
const MUTED_GRAY = '#8E8E93';
// Amber-yellow for the Edit swipe action (sits just before Delete on the trailing edge).
const EDIT_YELLOW = '#F59E0B';

type ProjectRowData = { project: Project; total: number; completed: number };

/**
 * One project row: a color dot (gray for Inbox / colorless projects), the name,
 * and a trailing count of remaining (uncompleted) tasks — hidden when none are left.
 * The whole row is tappable via `contentShape` + `onTapGesture`. Swipe actions
 * (Edit / Delete) are attached by the parent.
 */
// Non-solo projects get a subtle glyph: people for shared, globe for public.
// Private/solo projects stay quiet (no badge). Keyed by visibility.
type SFSymbol = React.ComponentProps<typeof Image>['systemName'];
const VISIBILITY_GLYPH: Record<string, SFSymbol> = {
  shared: 'person.2.fill',
  public: 'globe',
};

function ProjectRow({ row, onPress }: { row: ProjectRowData; onPress: () => void }) {
  const { project, total, completed } = row;
  const remaining = total - completed;
  const visibilityGlyph = VISIBILITY_GLYPH[project.visibility ?? 'private'];
  return (
    <HStack spacing={12} modifiers={[contentShape(shapes.rectangle()), onTapGesture(onPress)]}>
      {/* key on the color so the native Image re-paints when the color changes
          (the SwiftUI color prop can otherwise stick to its first value). */}
      <Image
        key={project.color ?? 'none'}
        systemName="circle.fill"
        size={12}
        color={project.color ?? MUTED_GRAY}
      />
      <Text>{project.name}</Text>
      {visibilityGlyph ? <Image systemName={visibilityGlyph} size={12} color={MUTED_GRAY} /> : null}
      <Spacer />
      {remaining > 0 ? (
        <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>{String(remaining)}</Text>
      ) : null}
    </HStack>
  );
}

/**
 * Projects landing — a native @expo/ui `List` of tappable project rows (replaces
 * the old accordion ProjectGroup stack). Inbox sorts first and opens its own detail
 * view; real projects open `/project/[id]`. Pull-to-refresh via `refreshable`. Each
 * real project carries native swipe actions: Edit (opens the project editor) and
 * Delete (confirm first — cascades to all tasks). Inbox has no swipe actions.
 */
export default function ProjectsScreen() {
  const composerBottomInset = useBarReserve();
  const router = useRouter();
  const projectPath = useSegments().some((segment) => segment === '(search)')
    ? '/(tabs)/(search)/project/[id]' as const
    : '/(tabs)/(projects)/project/[id]' as const;
  const params = useLocalSearchParams<{ compose?: string; organizationId?: string }>();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { scrollModifier, headerTitle } = useCollapsingTitle('Projects');

  // Counts, not rows. The screen shows two numbers per project and used to load every
  // task in the database to add them up.
  const {
    data: taskCounts,
    isLoading: countsLoading,
    refetch: refetchCounts,
  } = useProjectTaskCounts();
  const {
    data: allProjects = [],
    isLoading: projectsLoading,
    isError: projectsFailed,
    error: projectsError,
    refetch: refetchProjects,
  } = useProjects();
  const { data: orgs = [] } = useOrganizations();
  const { data: discoverable = [] } = useDiscoverableOrganizations();
  const { join, pending: joinPending } = useJoinDiscoverable();
  const dismissedOrgIds = useOrgDiscoveryStore((s) => s.dismissedOrgIds);
  const dismissOrg = useOrgDiscoveryStore((s) => s.dismiss);
  const captures = useProjectCapture();
  const network = useApiNetworkStore((state) => state.status);
  const askAvailability = useComputerAvailability('ask');
  const planAvailability = useComputerAvailability('project-plan');
  const queueAvailability = useComputerAvailability('turn-queue');
  const availability = !askAvailability.canSend
    ? askAvailability
    : !planAvailability.canSend
      ? planAvailability
      : queueAvailability;
  const pendingCapture =
    captures.requests.find((request) => request.state === 'failed' || request.state === 'needs_input') ??
    captures.requests.find((request) => request.state !== 'done');
  const captureStatus = pendingCapture
    ? projectCaptureStatus(pendingCapture, network, availability)
    : undefined;
  const captureId = React.useRef<string | undefined>(undefined);
  const [captureDraft, setCaptureDraft] = React.useState('');
  const deleteProject = useDeleteProject();
  const openProjectSheet = useProjectSheetStore((s) => s.openSheet);
  const [composing, setComposing] = React.useState(params.compose === 'true');
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the list + composer into a readable column on a wide iPad; no-op on a phone (#304).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const projects = React.useMemo(() => allProjects.filter((p) => !p.isArchived), [allProjects]);
  const isLoading = countsLoading || projectsLoading;

  // Inbox first, then projects oldest-first, which is the order groupTasksByProject used
  // to impose. Counts are root tasks only (no subtasks), same as the old header.
  const rows = React.useMemo<ProjectRowData[]>(() => {
    const ordered = [
      INBOX_PROJECT,
      ...[...projects].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      ),
    ];
    return ordered.map((project) => {
      // The Inbox is a virtual project, so its tasks are the ones with no project at all.
      const counts = taskCounts?.get(project.id === INBOX_PROJECT_ID ? null : project.id);
      return {
        project,
        total: counts?.total ?? 0,
        completed: counts?.completed ?? 0,
      };
    });
  }, [taskCounts, projects]);

  /**
   * One section per owner: your own projects, then each organization you belong to.
   *
   * When you're in no organization — which is almost everyone, and stays the
   * default — this collapses to a single untitled section, i.e. exactly the
   * screen that existed before. That's the point: the org layer has to be
   * invisible until you're actually in one.
   *
   * A section header is the qualifier here, which is why rows carry no
   * "Neucleosoft / " prefix. Today is flat and does need one.
   */
  const sections = React.useMemo(() => {
    // A guest reaches named projects, not the organization — `/organizations/:id`
    // 404s for them and `decideProjectAccess` refuses org-wide access. Giving them
    // a section headed with the org's name says "here is Neucleosoft, browse it",
    // which is a promise the server won't keep, so their projects go under
    // "Shared with you" and the org itself isn't advertised.
    const browsable = orgs.filter((o) => o.viewerRole !== 'guest');
    if (orgs.length === 0) return [{ key: 'all', title: undefined, rows }];

    const browsableIds = new Set(browsable.map((o) => o.id));
    const byOrg = new Map<string, ProjectRowData[]>();
    const personal: ProjectRowData[] = [];
    const guested: ProjectRowData[] = [];
    for (const r of rows) {
      const orgId = r.project.organizationId;
      if (!orgId) {
        personal.push(r);
        continue;
      }
      if (!browsableIds.has(orgId)) {
        guested.push(r);
        continue;
      }
      const bucket = byOrg.get(orgId);
      if (bucket) bucket.push(r);
      else byOrg.set(orgId, [r]);
    }

    const out: { key: string; title?: string; rows: ProjectRowData[] }[] = [
      { key: 'personal', title: 'Personal', rows: personal },
    ];
    for (const org of browsable) {
      out.push({ key: org.id, title: org.name, rows: byOrg.get(org.id) ?? [] });
    }
    // Only when there's something in it — an empty "Shared with you" is an
    // invitation to wonder what's missing.
    if (guested.length > 0) {
      out.push({ key: 'guest', title: 'Shared with you', rows: guested });
    }
    return out;
  }, [rows, orgs]);
  const shownProjects = React.useMemo(() => sections.flatMap((s) => s.rows.map((r) => r.project)), [sections]);
  useCommandScreen('projects', 'Projects', 'project', shownProjects);

  /**
   * Your company is already on Lucidity and you'd never know. Settings →
   * Organizations is four taps deep and nobody goes looking for a thing they
   * don't know exists — which is exactly the case for anyone who had an account
   * before their org did. So it comes to them, once, on the screen the org would
   * change.
   *
   * Dismissal is per-org and persisted. Settings still lists them afterwards, so
   * waving it away costs nothing.
   */
  const offers = React.useMemo(
    () => discoverable.filter((o) => !dismissedOrgIds.includes(o.id)),
    [discoverable, dismissedOrgIds]
  );

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchCounts(), refetchProjects()]);
  }, [refetchCounts, refetchProjects]);

  const handleCreateProject = React.useCallback(() => {
    if (composing) return;
    captureId.current = undefined;
    setCaptureDraft('');
    setComposing(true);
  }, [composing]);
  const reviewCapture = (request: ProjectCapture) => {
    if (!['failed', 'needs_input'].includes(request.state)) {
      Alert.alert(
        captureStatus?.title ?? 'Project draft saved',
        captureStatus?.detail ?? 'Your project is being created.'
      );
      return;
    }
    const edit = () => {
      captureId.current = request.id;
      setCaptureDraft(request.text);
      setComposing(true);
    };
    if (request.state === 'needs_input' && request.note) {
      Alert.alert('More detail needed', request.note, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Edit request', onPress: edit },
      ]);
    } else {
      edit();
    }
  };
  const handleSubmitProject = React.useCallback(
    async (text: string) => {
      const queue = captures.queue;
      if (!queue) throw new Error('Project creation is still loading. Your text is kept here.');
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      captureId.current ??= await queue.enqueue(text, params.organizationId ?? null, timeZone);
      await queue.submit(text, params.organizationId ?? null, timeZone, captureId.current);
    },
    [captures.queue, params.organizationId]
  );

  // Swipe-to-delete a project — confirm first (cascades to all its tasks). A custom
  // swipe Button doesn't auto-remove the row, so the optimistic removal in
  // useDeleteProject runs only on confirm; Cancel simply leaves the row.
  const handleDeleteProject = React.useCallback(
    (row: ProjectRowData) => {
      Alert.alert(
        'Delete Project',
        `Delete "${row.project.name}" and all ${row.total} of its tasks?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => deleteProject.mutate(row.project.id),
          },
        ]
      );
    },
    [deleteProject]
  );

  const headerRight = React.useCallback(
    () => (
      <View style={layout.row}>
        <HeaderGlassButton systemImage="plus" onPress={handleCreateProject} />
        <UserMenu />
      </View>
    ),
    [handleCreateProject]
  );

  if (isLoading && !captures.requests.length && !captures.error && !composing) {
    return (
      <>
        <Stack.Screen options={{ title: 'Projects', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{ title: 'Projects', headerRight, headerTitle }}
      />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
          {/* ZStack so the List fills the Host behind the translucent glass composer —
              same pattern as the project / Today screens. */}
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
              {/* Before the sections, not after — a failed fetch would otherwise
                  render as a lone Inbox row and read as "you have no projects". */}
              {projectsFailed ? (
                <Section>
                  <LoadFailed what="your projects" error={projectsError} />
                </Section>
              ) : null}

              {offers.length > 0 ? (
                <Section
                  title={offers.length === 1 ? 'Your team is here' : 'Your teams are here'}
                  footer={
                    <Text>
                      {offers.length === 1
                        ? `${offers[0]!.name} matches the domain on your email address.`
                        : 'These match the domain on your email address.'}
                    </Text>
                  }>
                  {offers.map((o) => (
                    <DiscoverOrgRow
                      key={o.id}
                      preview={o}
                      pending={joinPending}
                      onJoin={() => join(o)}
                    />
                  ))}
                  <Button
                    label="Not now"
                    onPress={() => offers.forEach((o) => dismissOrg(o.id))}
                  />
                </Section>
              ) : null}

              {sections.map((section) => (
                <Section key={section.key} title={section.title}>
                  {/* A section header with nothing under it reads as broken rather
                      than empty, and an org you've just made or just joined is
                      exactly when you'd see one. */}
                  {section.rows.length === 0 ? (
                    <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>
                      No projects here yet
                    </Text>
                  ) : null}
                  {section.rows.map((r) => {
                    const isInbox = r.project.id === INBOX_PROJECT_ID;
                    const open = () => router.push({ pathname: projectPath, params: { id: r.project.id } });

                    // Inbox can't be edited or deleted — render it without swipe actions.
                    if (isInbox) {
                      return <ProjectRow key={r.project.id} row={r} onPress={open} />;
                    }

                    return (
                      <SwipeActions key={r.project.id}>
                        <ProjectRow row={r} onPress={open} />
                        {/* Both actions on the trailing edge: Delete at the edge, Edit
                          (yellow) just before it. */}
                        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
                          <Button
                            label="Delete"
                            systemImage="trash"
                            role="destructive"
                            onPress={() => handleDeleteProject(r)}
                          />
                          <Button
                            label="Edit"
                            systemImage="pencil"
                            onPress={() => openProjectSheet(r.project)}
                            modifiers={[tint(EDIT_YELLOW)]}
                          />
                        </SwipeActions.Actions>
                      </SwipeActions>
                    );
                  })}
                </Section>
              ))}
              <ListBottomInset />
            </List>
            {!composing && (pendingCapture || captures.error) ? (
              <ProjectCaptureStatus
                message={captures.error ? 'Your saved project needs attention' : captureStatus!.title}
                spinning={!!captureStatus?.spinning}
                bottomInset={composerBottomInset}
                onPress={() =>
                  captures.error
                    ? Alert.alert('Project draft', captures.error)
                    : reviewCapture(pendingCapture!)
                }
                onRemove={
                  pendingCapture && !['planning', 'saving'].includes(pendingCapture.state)
                    ? () => {
                        void captures.queue
                          ?.remove(pendingCapture.id)
                          .catch((error) => Alert.alert('Could not discard draft', error.message));
                      }
                    : undefined
                }
              />
            ) : null}
            {composing ? (
              <TaskComposer
                initialText={captureDraft}
                bottomInset={composerBottomInset}
                placeholder={params.organizationId
                  ? `New project in ${orgs.find((org) => org.id === params.organizationId)?.name ?? 'organization'}…`
                  : 'Project name or describe what to create…'}
                onSubmit={handleSubmitProject}
                onClose={() => setComposing(false)}
                surface
              />
            ) : null}
          </ZStack>
      </Host>
    </>
  );
}
