import { displayTaskDueDate } from '@lucidity/shared';
import { TaskRecurrenceSection } from './TaskRecurrenceSection';
import * as React from 'react';
import { Asset } from 'expo-asset';
import {
  Host,
  BottomSheet,
  Group,
  VStack,
  ZStack,
  HStack,
  Text,
  Button,
  Image,
  Spacer,
  List,
  Section,
  Menu,
  Slider,
  DatePicker,
  Toggle,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  presentationDetents,
  presentationDragIndicator,
  buttonStyle,
  glassEffect,
  hidden,
  disabled,
  deleteDisabled,
  datePickerStyle,
  labelsHidden,
  lineLimit,
  truncationMode,
  multilineTextAlignment,
  foregroundStyle,
  onTapGesture,
  contentShape,
  shapes,
  resizable,
  accessibilityLabel,
  clipShape,
  listStyle,
  font,
  textFieldStyle,
  scrollDismissesKeyboard,
  symbolEffect,
} from '@/lib/ui/modifiers';
import { useRouter } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useRemoteImageUri } from '@/hooks/useRemoteImageUri';
import { useQueryClient } from '@tanstack/react-query';
import { useSheetStore } from '@/stores/sheetStore';
import { useToastStore } from '@/stores/toastStore';
import {
  useTasks,
  useUpdateTask,
  useToggleTask,
  useReorderTasks,
  useCreateTask,
} from '@/hooks/useTasks';
import { useProjects } from '@/hooks/useProjects';
import { useAssignees } from '@/hooks/useAssignees';
import { useMilestones } from '@/hooks/useMilestones';
import { useUndoableDeleteTask } from '@/hooks/useUndoableDeleteTask';
import { useComments, useCreateComment, useUndoableDeleteComment } from '@/hooks/useComments';
import { useTaskActivity } from '@/hooks/useTaskActivity';
import { useMe } from '@/hooks/useMe';
import { taskTimeline } from '@/lib/taskActivity';
import { TaskActivityRow } from './TaskActivityRow';
import { useUser } from '@clerk/clerk-expo';
import { StatusPill } from '@/components/TaskSheet/StatusPill';
import { SmartCaptureSection } from './SmartCaptureSection';
import { EditableField } from '@/components/native/EditableField';
import { MarkdownView } from '@/components/native/MarkdownView';
import { TaskComposer } from '@/components/native/TaskComposer';
import { findTask, invalidateTasks } from '@/hooks/taskCache';
import { taskListConfirmsRemoval } from '@/lib/taskSheet';
import {
  INBOX_PROJECT_ID,
  getSubtasks,
  getSubtaskProgress,
  formatRelativeTime,
} from '@/utils/helpers';
import type { Task, UpdateTask, Comment } from '@lucidity/shared';
import { taskIdentifier, formatCapturedDueDate } from '@lucidity/shared';
import { commentAgent, commentAuthorLabel } from '@/lib/commentAttribution';
import { commentAgentAsset } from './commentAgentAssets';

// Match the tinted, larger SF Symbols that Picker rows render automatically.
const ICON_BLUE = '#0A84FF';
const ICON_SIZE = 22;
// Fixed leading-icon column width so every row's label lines up. Tune to taste.
const ICON_COL = 30;
// Secondary gray for the trailing selected-value text + chevron (systemGray, reads in both modes).
const MENU_VALUE_GRAY = '#8E8E93';
// Subtask checkbox: green when complete, systemGray3 ring when not.
const SUBTASK_DONE_GREEN = '#22C55E';
const CHECKBOX_GRAY = '#C7C7CC';
// iOS system red for the destructive delete action.
const DESTRUCTIVE_RED = '#FF3B30';

// Native Image needs a file URI. Associate cached state with the source asset so
// changing provider/theme never flashes the previous logo while the new one loads.
function useAgentLogoUri(module: number | null): string | null {
  const asset = React.useMemo(
    () => module === null ? null : Asset.fromModule(module),
    [module],
  );
  const [loaded, setLoaded] = React.useState<{ asset: Asset; uri: string } | null>(null);
  React.useEffect(() => {
    if (!asset || asset.localUri) return;
    let active = true;
    asset.downloadAsync()
      .then((downloaded) => {
        if (active && downloaded.localUri) setLoaded({ asset, uri: downloaded.localUri });
      })
      .catch(() => { /* Keep the AI fallback when an asset cannot be loaded. */ });
    return () => {
      active = false;
    };
  }, [asset]);
  return asset?.localUri ?? (loaded?.asset === asset ? loaded?.uri ?? null : null);
}

// BFS over parentTaskId to collect every descendant of a task — excluded from the
// parent picker so a task can't be nested under its own child (no cycles).
function getDescendantIds(tasks: Task[], taskId: string): Set<string> {
  const descendants = new Set<string>();
  const queue = [taskId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const t of tasks) {
      if (t.parentTaskId === current && !descendants.has(t.id)) {
        descendants.add(t.id);
        queue.push(t.id);
      }
    }
  }
  return descendants;
}

const MILESTONE_NONE = '__none__';
const REPEAT_NONE = '__never__';
const REPEAT_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
] as const;

type MenuOption = { value: string; label: string };

/**
 * A menu-backed option row (Project / Milestone / Repeat). Built on `Menu` (not the
 * native `Picker`) because a menu-style Picker auto-renders its selected value as
 * trailing detail text that wraps vertically in a List row — `lineLimit(1)` on the
 * Picker doesn't reach that internal label. Here the value `Text` is ours, so
 * `frame(maxWidth: Infinity, alignment: 'trailing')` + `lineLimit(1)` +
 * `truncationMode('tail')` makes a long name truncate with an ellipsis instead.
 */
/** Menu selection sentinel for "nobody", since MenuRow speaks in strings. */
const UNASSIGNED = '__unassigned__';

function MenuRow({
  icon,
  label,
  value,
  options,
  selection,
  onSelect,
}: {
  icon: React.ComponentProps<typeof Image>['systemName'];
  label: string;
  value: string;
  options: readonly MenuOption[];
  selection: string;
  onSelect: (value: string) => void;
}) {
  return (
    <HStack spacing={8}>
      <Image
        systemName={icon}
        size={ICON_SIZE}
        color={ICON_BLUE}
        modifiers={[frame({ width: ICON_COL })]}
      />
      <Text>{label}</Text>
      <Menu
        label={
          <HStack spacing={4} modifiers={[frame({ maxWidth: Infinity, alignment: 'trailing' })]}>
            <Text
              modifiers={[
                foregroundStyle(MENU_VALUE_GRAY),
                lineLimit(1),
                truncationMode('tail'),
                frame({ maxWidth: Infinity, alignment: 'trailing' }),
              ]}>
              {value}
            </Text>
            <Image systemName="chevron.up.chevron.down" size={12} color={MENU_VALUE_GRAY} />
          </HStack>
        }>
        {options.map((o) => (
          <Button
            key={o.value}
            label={o.label}
            systemImage={o.value === selection ? 'checkmark' : undefined}
            onPress={() => {
              if (o.value !== selection) onSelect(o.value);
            }}
          />
        ))}
      </Menu>
    </HStack>
  );
}

/**
 * Priority slider row. Keeps the live drag value in LOCAL state so dragging only
 * re-renders this row (not the whole sheet), and commits once on release.
 */
const PriorityRow = React.memo(function PriorityRow({
  priority,
  onCommit,
}: {
  priority: number;
  onCommit: (priority: number) => void;
}) {
  const [live, setLive] = React.useState<number | null>(null);
  const liveRef = React.useRef<number | null>(null);

  return (
    <VStack spacing={4}>
      <HStack spacing={8}>
        <Image
          systemName="exclamationmark.circle"
          size={ICON_SIZE}
          color={ICON_BLUE}
          modifiers={[frame({ width: ICON_COL })]}
        />
        <Text>Priority</Text>
        <Spacer />
        <Text>{String(live ?? priority)}</Text>
      </HStack>
      <Slider
        value={priority}
        min={100}
        max={1000}
        step={100}
        onValueChange={(v) => {
          const val = Math.round(v);
          liveRef.current = val;
          setLive(val);
        }}
        onEditingChanged={(editing) => {
          if (!editing) {
            const val = liveRef.current;
            liveRef.current = null;
            setLive(null);
            if (val != null && val !== priority) onCommit(val);
          }
        }}
      />
    </VStack>
  );
});

/** A single subtask row: native circle checkbox + title + nested progress. */
function SubtaskRow({
  task,
  progress,
  onToggle,
  onOpen,
}: {
  task: Task;
  progress: { completed: number; total: number } | null;
  onToggle?: () => void;
  onOpen: () => void;
}) {
  const completed = task.status === 'completed';
  const titleMods = [
    lineLimit(1),
    truncationMode('tail'),
    frame({ maxWidth: Infinity, alignment: 'leading' }),
    ...(completed ? [foregroundStyle(MENU_VALUE_GRAY)] : []),
  ];
  return (
    <HStack spacing={12} modifiers={[contentShape(shapes.rectangle()), onTapGesture(onOpen)]}>
      <Image
        systemName={completed ? 'checkmark.circle.fill' : 'circle'}
        size={22}
        color={completed ? SUBTASK_DONE_GREEN : CHECKBOX_GRAY}
        onPress={onToggle}
      />
      <Text modifiers={titleMods}>{task.title}</Text>
      {progress ? (
        <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>
          {`${progress.completed}/${progress.total}`}
        </Text>
      ) : null}
    </HStack>
  );
}

/**
 * The open task's subtasks as a native `List.ForEach` (swipe-to-delete + long-press
 * drag-to-reorder). Owns a LOCAL ordered copy so a reorder reflects immediately —
 * `useReorderTasks` only invalidates on settle, so without this the row would snap
 * back until the refetch lands. Memoized + given a stable `subtasks` prop so its own
 * re-renders (from the mutation hooks) don't resync and clobber an in-flight drag.
 *
 * Returns a Fragment (not a VStack) on purpose: the `List.ForEach` must stay a direct
 * child of the parent `List` for its native reorder/delete gestures to bind.
 */
const SubtaskSection = React.memo(function SubtaskSection({
  subtasks,
  allTasks,
  onOpen,
  onAdd,
  readOnly = false,
}: {
  subtasks: Task[];
  allTasks: Task[];
  onOpen: (task: Task) => void;
  onAdd: () => void;
  readOnly?: boolean;
}) {
  const reorderTasks = useReorderTasks();
  const toggleTask = useToggleTask();
  const { deleteTask } = useUndoableDeleteTask();

  const [order, setOrder] = React.useState(subtasks);
  React.useEffect(() => {
    setOrder(subtasks);
  }, [subtasks]);

  const completedCount = order.filter((t) => t.status === 'completed').length;

  return (
    <>
      {order.length > 0 ? (
        <>
          <HStack modifiers={[padding({ leading: 4, top: 4 })]}>
            <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>Subtasks</Text>
            <Spacer />
            <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>
              {`${completedCount}/${order.length}`}
            </Text>
          </HStack>
          {/* A List.ForEach stays drag/swipe-interactive even with null handlers, so
              in read-only we render plain rows (no ForEach) — no reorder, no swipe. */}
          {readOnly ? (
            order.map((st) => (
              <SubtaskRow
                key={st.id}
                task={st}
                progress={getSubtaskProgress(allTasks, st.id)}
                onOpen={() => onOpen(st)}
              />
            ))
          ) : (
            <List.ForEach
              onMove={(from, to) => {
                const next = [...order];
                const src = from[0];
                const [moved] = next.splice(src, 1);
                // Mirror SwiftUI's Array.move(fromOffsets:toOffset:) index semantics.
                next.splice(src < to ? to - 1 : to, 0, moved);
                setOrder(next);
                reorderTasks.mutate(next.map((t) => t.id));
              }}
              onDelete={(indices) => {
                indices.forEach((i) => {
                  const t = order[i];
                  if (t) deleteTask(t.id);
                });
              }}>
              {order.map((st) => (
                <SubtaskRow
                  key={st.id}
                  task={st}
                  progress={getSubtaskProgress(allTasks, st.id)}
                  onToggle={() => toggleTask.mutate(st.id)}
                  onOpen={() => onOpen(st)}
                />
              ))}
            </List.ForEach>
          )}
        </>
      ) : null}

      {readOnly ? null : (
        <HStack spacing={12} modifiers={[contentShape(shapes.rectangle()), onTapGesture(onAdd)]}>
          <Image systemName="plus.circle.fill" size={22} color={ICON_BLUE} />
          <Text modifiers={[foregroundStyle(ICON_BLUE)]}>Add Subtask</Text>
          <Spacer />
        </HStack>
      )}
    </>
  );
});

/**
 * Native undo bar for in-sheet deletes. The app's RN `<Toast>` renders at the React
 * root, which sits BEHIND the UIKit-presented native sheet — so it's invisible while
 * the sheet is open. This bar subscribes to the same `toastStore` (reusing its timer +
 * undo restore) but paints inside the SwiftUI sheet, so it shows above it.
 */
function NativeUndoBar() {
  const visible = useToastStore((s) => s.visible);
  const message = useToastStore((s) => s.message);
  const handleUndo = useToastStore((s) => s.handleUndo);

  if (!visible) return null;

  return (
    <HStack
      spacing={12}
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 16, vertical: 12 }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
        padding({ leading: 8, trailing: 8, bottom: 8 }),
      ]}>
      <Text>{message}</Text>
      <Spacer />
      <Button label="Undo" onPress={handleUndo} modifiers={[buttonStyle('borderless')]} />
    </HStack>
  );
}

/** Agent marks identify the provider; the author label still names the person it acted for. */
function CommentRow({
  comment,
  displayName,
  avatarUrl,
  onPressAuthor,
  deletable = false,
}: {
  comment: Comment;
  displayName: string;
  avatarUrl: string | null;
  onPressAuthor?: () => void;
  deletable?: boolean;
}) {
  // Branch on authorKind, not `source`. `source` is the legacy field and the server now
  // keeps the two in lockstep, but authorKind is the one that means what it says.
  const agent = commentAgent(comment);
  const { colorScheme } = useColorScheme();
  const agentLogoUri = useAgentLogoUri(
    agent ? commentAgentAsset(agent.provider, colorScheme === 'dark') : null,
  );
  const avatarLocalUri = useRemoteImageUri(agent ? null : avatarUrl);
  return (
    <VStack
      spacing={4}
      alignment="leading"
      modifiers={[deleteDisabled(!deletable), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        {agent && agentLogoUri ? (
          <Image
            uiImage={agentLogoUri}
            modifiers={[
              resizable(),
              frame({ width: 20, height: 20 }),
              ...(agent.provider === 'claude' ? [clipShape('circle')] : []),
              accessibilityLabel(`${agent.name} AI comment`),
            ]}
          />
        ) : !agent && avatarLocalUri ? (
          <Image
            uiImage={avatarLocalUri}
            modifiers={[resizable(), frame({ width: 20, height: 20 }), clipShape('circle')]}
          />
        ) : (
          <Image
            systemName={agent ? 'sparkles' : 'person.crop.circle.fill'}
            size={16}
            color={MENU_VALUE_GRAY}
            modifiers={agent ? [accessibilityLabel('AI comment')] : []}
          />
        )}
        <Text
          modifiers={[
            font({ size: 16, weight: 'medium' }),
            lineLimit(3),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
            ...(onPressAuthor
              ? [contentShape(shapes.rectangle()), onTapGesture(onPressAuthor)]
              : []),
          ]}>
          {displayName}
        </Text>
      </HStack>
      <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY), font({ size: 12 }), padding({ bottom: 8 })]}>
        {formatRelativeTime(comment.createdAt)}
      </Text>
      {/* Full markdown — headings/lists/code-blocks/inline — via the native renderer. */}
      <MarkdownView content={comment.content} dark={colorScheme === 'dark'} />
    </VStack>
  );
}

/**
 * The task's comments as their OWN inset-grouped `Section` after task details:
 * a count header row, a `List.ForEach` of comment rows
 * (swipe-to-delete via `useDeleteComment`'s optimistic removal), and an "Add Comment"
 * row that opens the shared floating composer.
 */
function ActivitySection({
  taskId,
  onAdd,
  readOnly = false,
}: {
  taskId: string;
  onAdd: () => void;
  readOnly?: boolean;
}) {
  const { user } = useUser();
  const comments = useComments(taskId);
  const activity = useTaskActivity(taskId);
  const me = useMe();
  const { deleteComment } = useUndoableDeleteComment();
  const router = useRouter();

  const userName = user?.username || user?.fullName?.toLowerCase().replace(/\s+/g, '') || 'you';
  // Tapping a comment author opens their profile — the entry point #244 was built for.
  // Only offered when they have a handle, since that's what the route keys on.
  const openProfile = React.useCallback(
    (handle: string) => router.push(`/profile/${handle}`),
    [router],
  );

  const list = taskTimeline(comments.data ?? [], activity.data?.pages.flatMap((page) => page.events) ?? []);
  const [expanded, setExpanded] = React.useState(true);
  const renderEntry = (entry: (typeof list)[number]) => entry.kind === 'event' ? (
    <TaskActivityRow key={entry.id} event={entry.event} />
  ) : (
    <CommentRow
      key={entry.id}
      comment={entry.comment}
      displayName={commentAuthorLabel(entry.comment, userName)}
      avatarUrl={entry.comment.authorAvatarUrl ?? null}
      deletable={!readOnly && entry.comment.userId === me.data?.id}
      onPressAuthor={entry.comment.authorHandle ? () => openProfile(entry.comment.authorHandle!) : undefined}
    />
  );

  return (
    <Section>
      {/* Header doubles as the collapse toggle (insetGrouped can't use the native
          collapsible Section, which is sidebar-only). */}
      <HStack
        spacing={6}
        modifiers={[
          contentShape(shapes.rectangle()),
          padding({ leading: 4, top: 2, bottom: 2 }),
          onTapGesture(() => setExpanded((e) => !e)),
        ]}>
        <Image systemName="bubble.left" size={ICON_SIZE - 4} color={MENU_VALUE_GRAY} />
        <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>
          Activity
        </Text>
        <Spacer />
        <Image
          systemName={expanded ? 'chevron.down' : 'chevron.right'}
          size={13}
          color={MENU_VALUE_GRAY}
        />
      </HStack>

      {expanded ? (
        <>
          {comments.isPending ? <Text>{comments.fetchStatus === 'paused' ? 'Connect to load comments.' : 'Loading comments…'}</Text> : null}
          {activity.isPending ? <Text>{activity.fetchStatus === 'paused' ? 'Connect to load changes.' : 'Loading changes…'}</Text> : null}
          {comments.isError ? <Button label="Couldn’t load comments. Retry" onPress={() => void comments.refetch()} /> : null}
          {activity.isError ? <Button label="Couldn’t load changes. Retry" onPress={() => void activity.refetch()} /> : null}
          {activity.hasNextPage ? (
            <Button label={activity.isFetchingNextPage ? 'Loading earlier changes…' : 'Load earlier changes'}
              onPress={() => void activity.fetchNextPage()}
              modifiers={[disabled(activity.isFetching)]} />
          ) : null}
          {comments.data && activity.data && !list.length ? <Text>No activity yet.</Text> : null}
          {list.length > 0 ? (
            readOnly ? (
              // Plain rows (no ForEach) so swipe-to-delete is gone, not just inert.
              list.map(renderEntry)
            ) : (
              <List.ForEach
                onDelete={(indices) => {
                  indices.forEach((i) => {
                    const entry = list[i];
                    if (entry?.kind === 'comment' && entry.comment.userId === me.data?.id) {
                      deleteComment(taskId, entry.comment.id);
                    }
                  });
                }}>
                {list.map(renderEntry)}
              </List.ForEach>
            )
          ) : null}

          {readOnly ? null : (
            <HStack
              spacing={12}
              modifiers={[contentShape(shapes.rectangle()), onTapGesture(onAdd)]}>
              <Image systemName="plus.circle.fill" size={22} color={ICON_BLUE} />
              <Text modifiers={[foregroundStyle(ICON_BLUE)]}>Add Comment</Text>
              <Spacer />
            </HStack>
          )}
        </>
      ) : null}
    </Section>
  );
}

/**
 * Adapts the shared {@link TaskComposer} to the sheet's "Add Subtask"/"Add Comment"
 * actions — maps the entered text to the right mutation. Only mounted while `mode`
 * is set.
 */
function Composer({
  mode,
  task,
  onClose,
}: {
  mode: 'subtask' | 'comment';
  task: Task;
  onClose: () => void;
}) {
  const createTask = useCreateTask();
  const createComment = useCreateComment();

  const handleSubmit = (v: string) => {
    if (mode === 'subtask') {
      createTask.mutate({
        title: v,
        projectId: task.projectId,
        parentTaskId: task.id,
        status: 'pending',
        priority: 500,
      });
    } else {
      createComment.mutate({ taskId: task.id, content: v });
    }
  };

  return (
    <TaskComposer
      placeholder={mode === 'subtask' ? 'Add subtask…' : 'Add comment…'}
      onSubmit={handleSubmit}
      onClose={onClose}
    />
  );
}

const PARENT_NONE = '__noparent__';

/**
 * Single global native (@expo/ui) bottom sheet for task details. Mounted once in
 * the root layout (signed-in only) and driven by `sheetStore.isPresented`. Sources
 * its own data from hooks. Phases done: 3.1 shell, 3.2 top bar + status pill,
 * 3.3a options (Project/Milestone/Repeat pickers + priority slider). Still to
 * migrate: due/reminder pickers (3.3b), subtasks (3.4), comments (3.5), inline
 * title/description editing (3.6), parent picker (3.7).
 *
 * Canonical @expo/ui sheet pattern: each BottomSheet sits in its own zero-size
 * absolute Host, and the content Group MUST carry `frame({ maxWidth: Infinity })`
 * or the SwiftUI content collapses and the sheet presents invisibly.
 */
/**
 * One level of the stacked task sheet. Renders the BottomSheet for `taskStack[depth]`
 * with that task's full content, then recursively renders the next level *inside* its
 * own content so SwiftUI presents each drilled-in subtask as a real sheet stacked on
 * its parent (with the native scale-back / peeking edge). Recursion stops once there's
 * no task at this depth, so exactly `taskStack.length` levels render (plus one pre-
 * mounted look-ahead so the next drill animates in).
 */
function TaskSheetLevel({ depth }: { depth: number }) {
  const { colorScheme } = useColorScheme();

  const isPresented = useSheetStore((s) => s.isPresented);
  const taskStack = useSheetStore((s) => s.taskStack);
  const closeSheet = useSheetStore((s) => s.closeSheet);
  const onDismissed = useSheetStore((s) => s.onDismissed);
  const drillDown = useSheetStore((s) => s.drillDown);
  const updateTaskAt = useSheetStore((s) => s.updateTaskAt);
  const popToDepth = useSheetStore((s) => s.popToDepth);

  // The stack entry is a snapshot taken at openSheet/drillDown time — it identifies WHICH
  // task this level shows, but it can go stale (e.g. the #number the server assigns on
  // create lands in the ['tasks'] cache, not here).
  const stackTask = depth < taskStack.length ? taskStack[depth] : null;
  // This level's sheet is presented once the stack has reached (or passed) it.
  const presented = isPresented && taskStack.length > depth;
  // Closing this level: the root sheet closes the whole stack, while a stacked subtask
  // sheet just pops itself back to its parent (so it doesn't tear the parent down too).
  const handleClose = React.useCallback(
    () => (depth === 0 ? closeSheet() : popToDepth(depth)),
    [depth, closeSheet, popToDepth]
  );

  const queryClient = useQueryClient();

  // Source data globally (replaces the per-screen props). Auto-close if the open
  // task disappears from the list (deleted elsewhere). Scoped to the open task's own
  // project, which is where its subtasks live too, and not fetched at all with no sheet up.
  const taskList = useTasks(
    { projectId: stackTask?.projectId ?? null },
    { enabled: !!stackTask },
  );
  const { data: allTasks = [] } = taskList;
  const { data: allProjects = [] } = useProjects();
  const projects = allProjects.filter((p) => !p.isArchived);

  // Render the authoritative cached version of this task so server-assigned fields (the
  // #number minted on create) and edits made elsewhere show up live. Optimistic edits also
  // flow through the cache (useUpdateTask.onMutate), so this stays immediate. Falls back to
  // the stack snapshot only while the task isn't in the list yet (or is mid-delete).
  const task = React.useMemo(
    () => (stackTask ? (allTasks.find((t) => t.id === stackTask.id) ?? stackTask) : null),
    [stackTask, allTasks]
  );

  // After `task` above, not before — `.find` runs immediately, so reading `task`
  // any earlier is a TDZ crash that typecheck can't see through the closure.
  const taskProject = allProjects.find((p) => p.id === task?.projectId);
  const assignees = useAssignees(taskProject);

  const { data: milestones = [] } = useMilestones(task?.projectId ?? null);

  // View-access projects are read-only: gate every edit affordance in the sheet.
  // Inbox / no-project tasks are your own, so never read-only. (The server also
  // 403s writes for viewers — this just keeps the UI honest.)
  const readOnly =
    !!task?.projectId &&
    allProjects.find((p) => p.id === task.projectId)?.userAccess === 'view';

  // Stable per (allTasks, task.id) so SubtaskSection's local order isn't resynced
  // (and a live drag clobbered) on unrelated re-renders.
  const subtasks = React.useMemo(
    () => (task ? getSubtasks(allTasks, task.id) : []),
    [allTasks, task?.id]
  );

  const taskRemoved = taskListConfirmsRemoval(task?.id, taskList);
  React.useEffect(() => {
    if (taskRemoved) {
      // The task at this level vanished (deleted here or elsewhere): pop this level
      // back to its parent, or close the whole sheet if this is the root.
      if (depth === 0) closeSheet();
      else popToDepth(depth);
    }
  }, [taskRemoved, depth, closeSheet, popToDepth]);

  // While a title/description field is focused, the top-bar close button becomes a
  // "Done" button that blurs the field (the explicit save affordance for the
  // multiline notes, which can't submit on Enter). blurFieldRef holds the focused
  // field's blur fn.
  const [isEditingText, setIsEditingText] = React.useState(false);
  // The title is tap-to-edit so it can show the task number inline after the text in its
  // read-only display state; tapping swaps in the auto-focused field.
  const [editingTitle, setEditingTitle] = React.useState(false);
  // The description is likewise tap-to-edit: rendered markdown when read-only, raw markdown
  // in a monospaced field while editing.
  const [editingDesc, setEditingDesc] = React.useState(false);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  // Native state mirror of isRefreshing so the refresh SF Symbol spins (symbolEffect
  // rotate) while a refetch is in flight.
  const refreshingState = useNativeState(false);
  React.useEffect(() => {
    refreshingState.value = isRefreshing;
  }, [isRefreshing, refreshingState]);
  const blurFieldRef = React.useRef<(() => void) | null>(null);
  const handleFieldFocus = React.useCallback((blur: () => void) => {
    blurFieldRef.current = blur;
    setIsEditingText(true);
  }, []);
  const handleFieldBlur = React.useCallback(() => setIsEditingText(false), []);

  // The shared floating composer for adding subtasks/comments (null = hidden).
  const [composeMode, setComposeMode] = React.useState<'subtask' | 'comment' | null>(null);
  const addSubtask = React.useCallback(() => setComposeMode('subtask'), []);
  const addComment = React.useCallback(() => setComposeMode('comment'), []);
  const closeComposer = React.useCallback(() => setComposeMode(null), []);

  // Candidate parents for the Parent menu: every task except self, its descendants
  // (no cycles), and completed tasks. "None" detaches it to top-level.
  const parentOptions = React.useMemo(() => {
    if (!task) return [{ value: PARENT_NONE, label: 'None' }];
    const descendantIds = getDescendantIds(allTasks, task.id);
    return [
      { value: PARENT_NONE, label: 'None' },
      ...allTasks
        .filter((t) => t.id !== task.id && !descendantIds.has(t.id) && t.status !== 'completed')
        .map((t) => ({ value: t.id, label: t.title })),
    ];
  }, [task, allTasks]);

  // Optimistic field update; sync the server response back into the task stack
  // so the open sheet stays fresh (matches the old per-screen TaskSheet flow).
  const updateTask = useUpdateTask();
  const handleUpdateField = React.useCallback(
    (data: Partial<UpdateTask>) => {
      if (!task || readOnly) return;
      // Reflect the change in the open sheet immediately (optimistic) so the UI
      // doesn't wait for the server round-trip; the mutation also updates the
      // query cache and re-syncs the authoritative task on success.
      updateTaskAt(depth, { ...task, ...data } as Task);
      updateTask.mutate(
        { id: task.id, data },
        { onSuccess: (updatedTask) => updateTaskAt(depth, updatedTask) }
      );
    },
    [task, readOnly, depth, updateTask, updateTaskAt]
  );

  const handleParentChange = React.useCallback(
    (newParentId: string | null) => {
      if (!task || newParentId === task.parentTaskId) return;
      const update: Partial<UpdateTask> = { parentTaskId: newParentId };
      // Moving under a parent in another project re-homes the task (and clears its
      // now-invalid milestone), matching the old TaskOptions behavior.
      if (newParentId) {
        const newParent = allTasks.find((t) => t.id === newParentId);
        if (newParent && newParent.projectId !== task.projectId) {
          update.projectId = newParent.projectId;
          update.milestoneId = null;
        }
      }
      handleUpdateField(update);
    },
    [task, allTasks, handleUpdateField]
  );

  // Delete the open task (undoable). Removing it from the cache trips the auto-close
  // effect, so the sheet dismisses and the undo toast shows at the app root.
  const { deleteTask } = useUndoableDeleteTask();
  const handleDeleteTask = React.useCallback(() => {
    if (task) deleteTask(task.id);
  }, [task, deleteTask]);

  // Pull fresh data for the open task — its fields + comments — so changes made elsewhere
  // (e.g. comments written by Lucid/MCP) appear without reopening the sheet. After the
  // ['tasks'] list refetches, re-sync the authoritative task into the stack.
  const handleRefresh = React.useCallback(async () => {
    if (!task || isRefreshing) return;
    const id = task.id;
    setIsRefreshing(true);
    try {
      await Promise.all([
        invalidateTasks(queryClient),
        queryClient.invalidateQueries({ queryKey: ['comments', id] }),
      ]);
      const fresh = findTask(queryClient, id);
      if (fresh) updateTaskAt(depth, fresh);
    } finally {
      setIsRefreshing(false);
    }
  }, [task, depth, isRefreshing, queryClient, updateTaskAt]);

  // A circular Liquid Glass icon button (back / close).
  const circleGlass = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({
      glass: { variant: 'regular', interactive: true },
      shape: 'circle',
    }),
  ];

  // The prominent "save"/confirm affordance: a blue-tinted INTERACTIVE-GLASS circle.
  //
  // IMPORTANT — for a colored icon button, use interactive glass, NOT a flat
  // `background(color)` fill or a `*Prominent` button style:
  //   • A flat background fill has no material, so it loses the Liquid Glass press
  //     spring/bounce/shimmer and feels dead.
  //   • `glass`/`glassProminent` button styles hug the glyph and stay a capsule, leaving
  //     a gap between the fill and the frame edge (and a non-circular shape).
  // `glassEffect({ interactive: true, tint }, shape: 'circle')` keeps the native press
  // feel AND fills the circle edge-to-edge — the same recipe as circleGlass, just tinted.
  // Same 40×40 footprint as the close button so the status pill stays centered.
  const circleBlue = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({
      glass: { variant: 'regular', interactive: true, tint: ICON_BLUE },
      shape: 'circle',
    }),
  ];

  // Shared group modifiers applied to each sheet level (root sheet + the stacked child
  // sheet) so both present identically.
  const sheetGroupModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
    padding({ top: 28, leading: 8, trailing: 8 }),
    presentationDetents(['medium', 'large']),
    presentationDragIndicator('visible'),
  ];

  // The full, interactive content for the top-of-stack task. It lives in the root sheet
  // until a subtask is drilled into, then moves onto the stacked child sheet so the
  // current task always sits on the topmost sheet (its top bar keeps the back/close).
  const fullContent = (
    <VStack spacing={12}>
      {/* Top bar: [refresh] / status / [close|Done]. Refresh (left) balances close
          (right) so the status pill stays centered. No back button — a stacked subtask
          sheet is dismissed by swiping it down or its close button. Refresh hides while
          editing text (avoid refetching mid-edit). */}
      <HStack spacing={8} modifiers={[padding({ horizontal: 6 })]}>
        {/* Refresh stays mounted at its 40×40 size even while editing (just hidden +
            non-interactive then) so it remains the left counterweight to the right-side
            close/tick button — the two flanking Spacers only center the status pill when
            both flanks are equal width. */}
        {task ? (
          <Button
            onPress={handleRefresh}
            modifiers={
              isEditingText
                ? [...circleGlass, hidden(true)]
                : isRefreshing
                  ? [...circleGlass, disabled(true)]
                  : circleGlass
            }>
            <Image
              systemName="arrow.clockwise"
              size={18}
              modifiers={[
                symbolEffect(
                  { effect: 'rotate' },
                  { isActive: refreshingState, options: { speed: 2.5, repeat: 'continuous' } }
                ),
              ]}
            />
          </Button>
        ) : null}
        <Spacer />
        {task ? (
          <StatusPill
            status={task.status}
            onStatusChange={(status) => handleUpdateField({ status })}
            readOnly={readOnly}
          />
        ) : null}
        <Spacer />
        {isEditingText ? (
          // Blue interactive-glass tick (springs like the close button) — a clear "save"
          // affordance. See circleBlue above for why it's glass, not a flat fill.
          <Button onPress={() => blurFieldRef.current?.()} modifiers={circleBlue}>
            <Image systemName="checkmark" size={18} color="#FFFFFF" />
          </Button>
        ) : (
          <Button onPress={handleClose} modifiers={circleGlass}>
            <Image systemName="xmark" size={18} />
          </Button>
        )}
      </HStack>

      {task ? (
        editingTitle ? (
          <EditableField
            key={`title-${task.id}`}
            value={task.title}
            onCommit={(t) => handleUpdateField({ title: t })}
            onFocusEnter={handleFieldFocus}
            onFocusLeave={() => {
              handleFieldBlur();
              setEditingTitle(false);
            }}
            autoFocus
            multiline
            modifiers={[
              textFieldStyle('plain'),
              font({ size: 22, weight: 'semibold' }),
              multilineTextAlignment('leading'),
              frame({ maxWidth: Infinity, alignment: 'leading' }),
              // Negative bottom padding pulls the Notes card up to tighten the gap.
              padding({ leading: 16, trailing: 16, top: 8, bottom: -8 }),
            ]}
          />
        ) : (
          // Read-only display: the title with the task number concatenated inline
          // after the text (muted, smaller). Tap anywhere to edit. Keyed on what it shows:
          // a concatenated Text keeps its first string when only a child's text changes, so
          // a rename from Fast mode or another device left the old title here.
          <Text
            key={`${task.title}|${task.taskNumber ?? ''}`}
            modifiers={[
              font({ size: 22, weight: 'semibold' }),
              multilineTextAlignment('leading'),
              frame({ maxWidth: Infinity, alignment: 'leading' }),
              padding({ leading: 16, trailing: 16, top: 8, bottom: -8 }),
              contentShape(shapes.rectangle()),
              onTapGesture(() => {
                if (!readOnly) setEditingTitle(true);
              }),
            ]}>
            <Text>{task.title}</Text>
            {task.taskNumber != null ? (
              <Text
                modifiers={[
                  foregroundStyle(MENU_VALUE_GRAY),
                  font({ size: 15, weight: 'regular' }),
                ]}>
                {/* PROC-142 when the project has a key, bare #142 when it doesn't —
                    the same string the row shows and the one people quote. */}
                {`  ${taskIdentifier(taskProject?.key, task.taskNumber) ?? `#${task.taskNumber}`}`}
              </Text>
            ) : null}
          </Text>
        )
      ) : null}

      {/* What this task used to be called, when a move renumbered it. Someone who
          wrote OPEN-11 in a commit six months ago should be able to see that this
          is that task — the rename is only obvious from the side that did it. */}
      {task && task.previousIdentifiers?.length ? (
        <Text
          modifiers={[
            foregroundStyle(MENU_VALUE_GRAY),
            font({ size: 13 }),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
            padding({ leading: 16, trailing: 16, top: 2, bottom: 0 }),
          ]}>
          {`Was ${task.previousIdentifiers.join(', ')}`}
        </Text>
      ) : null}

      {/* List + bottom-floating bars share a ZStack so the in-sheet composer and undo
          bar float over the List's insetGrouped background — glass needs opaque content
          behind it to read transparent (a VStack sibling exposes the bare sheet → opaque).
          Mirrors the inline-composer pattern in app/project/[id].tsx. */}
      <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
        {task ? (
          <List modifiers={[listStyle('insetGrouped'), scrollDismissesKeyboard('interactively')]}>
            {/* Description lives in the scrollable list (not pinned) so a long note
                    scrolls away instead of hogging the top of the sheet. Tap-to-edit: the
                    rendered markdown shows read-only; tapping swaps in a monospaced field
                    that edits the raw markdown source (saved via the top-bar Done). */}
            {editingDesc ? (
              <EditableField
                key={`desc-${task.id}`}
                value={task.description ?? ''}
                onCommit={(t) => handleUpdateField({ description: t || null })}
                onFocusEnter={handleFieldFocus}
                onFocusLeave={() => {
                  handleFieldBlur();
                  setEditingDesc(false);
                }}
                allowEmpty
                multiline
                autoFocus
                placeholder="Description…"
                modifiers={[textFieldStyle('plain'), font({ design: 'monospaced', size: 14 })]}
              />
            ) : task.description ? (
              <VStack
                alignment="leading"
                modifiers={[
                  frame({ maxWidth: Infinity, alignment: 'leading' }),
                  contentShape(shapes.rectangle()),
                  onTapGesture(() => {
                    if (!readOnly) setEditingDesc(true);
                  }),
                ]}>
                <MarkdownView content={task.description} dark={colorScheme === 'dark'} />
              </VStack>
            ) : readOnly ? null : (
              <Text
                modifiers={[
                  foregroundStyle(MENU_VALUE_GRAY),
                  frame({ maxWidth: Infinity, alignment: 'leading' }),
                  contentShape(shapes.rectangle()),
                  onTapGesture(() => setEditingDesc(true)),
                ]}>
                Description…
              </Text>
            )}

            {!readOnly ? <SmartCaptureSection task={task} onUpdated={updated => {
              if (useSheetStore.getState().taskStack[depth]?.id === updated.id) updateTaskAt(depth, updated);
            }} onOpen={drillDown} /> : null}
            <SubtaskSection
              subtasks={subtasks}
              allTasks={allTasks}
              onOpen={drillDown}
              onAdd={addSubtask}
              readOnly={readOnly}
            />

            {/* Placement — where the task lives (project / milestone / parent) */}
            <Section>
              <MenuRow
                icon="folder"
                label="Project"
                value={
                  task.projectId
                    ? (allProjects.find((p) => p.id === task.projectId)?.name ?? 'None')
                    : 'None'
                }
                selection={task.projectId ?? INBOX_PROJECT_ID}
                options={[
                  { value: INBOX_PROJECT_ID, label: 'None' },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
                onSelect={(value) => {
                  const projectId = value === INBOX_PROJECT_ID ? null : value;
                  if (projectId !== task.projectId) {
                    handleUpdateField({ projectId, milestoneId: null });
                  }
                }}
              />

              {/* Who is DOING this, which `userId` never said — that's whoever
                  typed it in, and it can't be changed. Only offered on a project
                  task: an Inbox task is private, so you are the only possible
                  assignee and a picker would be noise. */}
              {task.projectId ? (
                <MenuRow
                  icon="person"
                  label="Assignee"
                  value={
                    assignees.find((a) => a.id === task.assigneeId)?.name ?? 'Anyone'
                  }
                  selection={task.assigneeId ?? UNASSIGNED}
                  options={[
                    { value: UNASSIGNED, label: 'Anyone' },
                    ...assignees.map((a) => ({ value: a.id, label: a.name })),
                  ]}
                  onSelect={(value) => {
                    const assigneeId = value === UNASSIGNED ? null : value;
                    if (assigneeId !== task.assigneeId) handleUpdateField({ assigneeId });
                  }}
                />
              ) : null}

              {task.projectId ? (
                <MenuRow
                  icon="flag"
                  label="Milestone"
                  value={
                    task.milestoneId
                      ? (milestones.find((m) => m.id === task.milestoneId)?.name ?? 'None')
                      : 'None'
                  }
                  selection={task.milestoneId ?? MILESTONE_NONE}
                  options={[
                    { value: MILESTONE_NONE, label: 'None' },
                    ...milestones.map((m) => ({ value: m.id, label: m.name })),
                  ]}
                  onSelect={(value) => {
                    const milestoneId = value === MILESTONE_NONE ? null : value;
                    if (milestoneId !== task.milestoneId) {
                      handleUpdateField({ milestoneId });
                    }
                  }}
                />
              ) : null}

              {/* Parent task — native Menu (lists valid parents; None detaches) */}
              <MenuRow
                icon="arrow.up.left"
                label="Parent"
                value={allTasks.find((t) => t.id === task.parentTaskId)?.title ?? 'None'}
                selection={task.parentTaskId ?? PARENT_NONE}
                options={parentOptions}
                onSelect={(value) => handleParentChange(value === PARENT_NONE ? null : value)}
              />
            </Section>

            {/* Scheduling — when/how the task is due */}
            <Section>
              {formatCapturedDueDate(task) ? <Text>{formatCapturedDueDate(task)!.label}</Text> : null}
              {/* Due date — single row: Add when empty, picker + clear when set */}
              {task.dueDate ? (
                <HStack spacing={8}>
                  <Image
                    systemName="calendar"
                    size={ICON_SIZE}
                    color={ICON_BLUE}
                    modifiers={[frame({ width: ICON_COL })]}
                  />
                  <Text>Due</Text>
                  <Spacer />
                  <DatePicker
                    selection={displayTaskDueDate(task)!}
                    displayedComponents={['date']}
                    onDateChange={(d) => handleUpdateField({ dueDate: d })}
                    modifiers={[datePickerStyle('compact'), labelsHidden()]}
                  />
                  <Image
                    systemName="xmark.circle.fill"
                    size={18}
                    color="#9CA3AF"
                    onPress={() => handleUpdateField({ dueDate: null })}
                  />
                </HStack>
              ) : (
                <HStack spacing={8}>
                  <Image
                    systemName="calendar"
                    size={ICON_SIZE}
                    color={ICON_BLUE}
                    modifiers={[frame({ width: ICON_COL })]}
                  />
                  <Text>Due Date</Text>
                  <Spacer />
                  <Button
                    label="Add"
                    onPress={() => handleUpdateField({ dueDate: new Date() })}
                    modifiers={[buttonStyle('borderless')]}
                  />
                </HStack>
              )}

              {task.dueDate ? (
                <MenuRow
                  icon="repeat"
                  label="Repeat"
                  value={
                    REPEAT_OPTIONS.find((r) => r.value === task.recurringFrequency)?.label ??
                    'Never'
                  }
                  selection={task.recurringFrequency ?? REPEAT_NONE}
                  options={[
                    { value: REPEAT_NONE, label: 'Never' },
                    ...REPEAT_OPTIONS.map((r) => ({ value: r.value, label: r.label })),
                  ]}
                  onSelect={(value) => {
                    const rf =
                      value === REPEAT_NONE
                        ? null
                        : (value as 'daily' | 'weekly' | 'monthly' | 'yearly');
                    if (rf !== task.recurringFrequency) {
                      handleUpdateField({ recurringFrequency: rf });
                    }
                  }}
                />
              ) : null}

              <PriorityRow
                priority={task.priority}
                onCommit={(priority) => handleUpdateField({ priority })}
              />

              {/* Reminder stays last within scheduling because its revealed
                    graphical calendar is tall. Discussion follows all settings. */}
              <HStack spacing={8}>
                <Image
                  systemName="bell"
                  size={ICON_SIZE}
                  color={ICON_BLUE}
                  modifiers={[frame({ width: ICON_COL })]}
                />
                <Text>{task.recurringFrequency ? 'One-time reminder' : 'Reminder'}</Text>
                <Spacer />
                <Toggle
                  isOn={!!task.reminderAt}
                  onIsOnChange={(on) =>
                    handleUpdateField({
                      reminderAt: on ? new Date(Date.now() + 60 * 60 * 1000) : null,
                    })
                  }
                  modifiers={[labelsHidden()]}
                />
              </HStack>
              {task.reminderAt ? (
                <DatePicker
                  selection={new Date(task.reminderAt)}
                  displayedComponents={['date', 'hourAndMinute']}
                  onDateChange={(d) => handleUpdateField({ reminderAt: d })}
                  modifiers={[datePickerStyle('graphical'), labelsHidden()]}
                />
              ) : null}
            </Section>

            {task.recurringFrequency || task.recurrenceVersion ? <TaskRecurrenceSection task={task} readOnly={readOnly} onUpdate={handleUpdateField} /> : null}

            <ActivitySection taskId={task.id} onAdd={addComment} readOnly={readOnly} />

            {/* Destructive delete — its own card at the end, centered red text */}
            <Section>
              <HStack
                modifiers={[contentShape(shapes.rectangle()), onTapGesture(handleDeleteTask)]}>
                <Spacer />
                <Text modifiers={[foregroundStyle(DESTRUCTIVE_RED)]}>Delete Task</Text>
                <Spacer />
              </HStack>
            </Section>
          </List>
        ) : null}

        <NativeUndoBar />

        {task && composeMode ? (
          <Composer key={composeMode} mode={composeMode} task={task} onClose={closeComposer} />
        ) : null}
      </ZStack>
    </VStack>
  );

  // Each level renders its own task's full content, then nests the next level inside so
  // SwiftUI stacks it as a real sheet on top (native scale-back / peek). A level with no
  // task is the recursion base: an unpresented sheet that renders nothing further.
  return (
    <BottomSheet
      isPresented={presented}
      onIsPresentedChange={(isOpen) => {
        if (isOpen) return;
        // Fires only on an interactive (swipe-down) dismiss — programmatic pops don't
        // re-enter here, since the native view guards prop/state equality, so there's no
        // double-pop. Root closes the whole sheet; a deeper level pops to its parent.
        if (depth === 0) closeSheet();
        else popToDepth(depth);
      }}
      onDismiss={depth === 0 ? onDismissed : undefined}>
      <Group modifiers={sheetGroupModifiers}>
        <VStack spacing={12}>
          {task ? fullContent : null}

          {/* Recurse: the next stack entry presents as a sheet on top of this one.
              Wrapped 0-height so its hidden anchor view doesn't consume layout space in
              this sheet. Only mounted when this level has a task (recursion base case). */}
          {task ? (
            <HStack modifiers={[frame({ height: 0 })]}>
              <TaskSheetLevel depth={depth + 1} />
            </HStack>
          ) : null}
        </VStack>
      </Group>
    </BottomSheet>
  );
}

/**
 * The global, drill-down task sheet. Mounted once at the signed-in app root and driven
 * by `sheetStore`. A single `Host` hosts a recursive stack of `TaskSheetLevel` sheets —
 * one per `taskStack` entry — so opening a subtask stacks a new native sheet on top of
 * its parent rather than swapping content in place.
 */
export function GlobalTaskSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <TaskSheetLevel depth={0} />
    </Host>
  );
}
