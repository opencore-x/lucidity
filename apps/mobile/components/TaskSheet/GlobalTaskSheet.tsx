import { openContentReport } from '@/lib/reportContent';
import { canShareTask, taskShareUrl } from '@/lib/shareTask';
import { FocusedCommentView } from './FocusedCommentView';
import { MentionCommentBody } from './MentionCommentBody';
import { LucidCommentStatus } from './LucidCommentStatus';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useTaskDetail } from '@/hooks/useLocalTasks';
import { displayTaskDueDate } from '@lucidity/shared';
import { TaskRecurrenceSection, TaskReminderRows } from './TaskRecurrenceSection';
import { TaskOptionRow as MenuRow } from './TaskOptionRow';
import * as React from 'react';
import { Modal, Platform, View, useWindowDimensions } from 'react-native';
import { Asset } from 'expo-asset';
import {
  Host,
  Divider,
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
  DatePicker,
  Menu,
  ShareLink,
} from '@expo/ui/swift-ui';
import {
  background,
  frame,
  padding,
  presentationDetents,
  presentationDragIndicator,
  interactiveDismissDisabled,
  buttonStyle,
  glassEffect,
  hidden,
  disabled,
  deleteDisabled,
  datePickerStyle,
  labelsHidden,
  lineLimit,
  fixedSize,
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
  listRowBackground,
  listRowSeparator,
  listRowInsets,
  font,
  textFieldStyle,
  scrollDismissesKeyboard,
  scrollContentBackground,
  useScrollGeometryChange,
  animation,
  Animation,
  onGeometryChange,
} from '@/lib/ui/modifiers';
import { useRouter, type Href } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useRemoteImageUri } from '@/hooks/useRemoteImageUri';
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
import { useTaskGoals } from '@/hooks/useTaskGoals';
import { useUndoableDeleteTask } from '@/hooks/useUndoableDeleteTask';
import { useComments, useCreateComment, useUndoableDeleteComment } from '@/hooks/useComments';
import { useTaskActivity } from '@/hooks/useTaskActivity';
import { useMe, useMyUserId } from '@/hooks/useMe';
import { taskTimeline } from '@/lib/taskActivity';
import { TaskTimelineRow } from './TaskTimelineRow';
import { TaskActivityRow } from './TaskActivityRow';
import { useUser } from '@clerk/clerk-expo';
import { StatusPill } from '@/components/TaskSheet/StatusPill';
import { splitTaskInput } from '@/lib/taskInput';
import { SmartCaptureSection } from './SmartCaptureSection';
import { EditableField } from '@/components/native/EditableField';
import { MarkdownView } from '@/components/native/MarkdownView';
import { TaskComposer } from '@/components/native/TaskComposer';
import { canEditSheetTask, taskListConfirmsRemoval } from '@/lib/taskSheet';
import {
  INBOX_PROJECT_ID,
  getSubtasks,
  getSubtaskProgress,
  formatRelativeTime,
} from '@/utils/helpers';
import type { Task, UpdateTask, Comment } from '@lucidity/shared';
import { formatCapturedDueDate } from '@lucidity/shared';
import { taskNumberLabel } from '@/lib/taskNumberLabel';
import { commentAgent, commentAuthorName, commentAttributionDetails, commentLucidRequester } from '@/lib/commentAttribution';
import { commentAgentAsset } from './commentAgentAssets';

// Match the tinted, larger SF Symbols that Picker rows render automatically.
const ICON_BLUE = '#0A84FF';
const ICON_SIZE = 22;
// Fixed leading-icon column width so every row's label lines up. Tune to taste.
const ICON_COL = 30;
const MENU_VALUE_GRAY = '#8E8E93';
// Subtask checkbox: green when complete, systemGray3 ring when not.
const SUBTASK_DONE_GREEN = '#22C55E';
const CHECKBOX_GRAY = '#C7C7CC';
// iOS system red for the destructive delete action.
const DESTRUCTIVE_RED = '#FF3B30';

// Native Image needs a file URI. Associate cached state with the source asset so
// changing provider/theme never flashes the previous logo while the new one loads.
function useBundledImageUri(module: number | null): string | null {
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

const PRIORITY_OPTIONS = [
  { value: '100', label: 'Urgent' },
  { value: '200', label: 'High' },
  { value: '500', label: 'Normal' },
  { value: '800', label: 'Low' },
  { value: '1000', label: 'Lowest' },
] as const;

/** Menu selection sentinel for "nobody", since MenuRow speaks in strings. */
const UNASSIGNED = '__unassigned__';

function SidebarOptionRow(props: React.ComponentProps<typeof MenuRow>) {
  return <MenuRow {...props} layout="stacked" />;
}

function PriorityRow({
  priority,
  readOnly,
  onCommit,
  layout = 'inline',
}: {
  layout?: 'inline' | 'stacked';
  priority: number;
  readOnly: boolean;
  onCommit: (priority: number) => void;
}) {
  const selection = String(priority);
  const selected = PRIORITY_OPTIONS.find((option) => option.value === selection);
  const custom = { value: selection, label: `Custom (${priority})` };

  return (
    <MenuRow
      icon="exclamationmark.circle"
      label="Priority"
      layout={layout}
      value={selected?.label ?? custom.label}
      selection={selection}
      options={selected ? PRIORITY_OPTIONS : [custom, ...PRIORITY_OPTIONS]}
      readOnly={readOnly}
      onSelect={(value) => onCommit(Number(value))}
    />
  );
}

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
                reorderTasks.mutate(next.map((t) => t.id), { onError: () => setOrder(order) });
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
  const actionLabel = useToastStore((s) => s.actionLabel);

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
      <Button label={actionLabel} onPress={handleUndo} modifiers={[buttonStyle('borderless')]} />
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
  onDelete,
}: {
  comment: Comment;
  displayName: string;
  avatarUrl: string | null;
  onPressAuthor?: () => void;
  deletable?: boolean;
  onDelete?: () => void;
}) {
  // Branch on authorKind, not `source`. `source` is the legacy field and the server now
  // keeps the two in lockstep, but authorKind is the one that means what it says.
  const agent = commentAgent(comment);
  const requester = commentLucidRequester(comment, useMyUserId());
  const { colorScheme } = useColorScheme();
  const agentLogoUri = useBundledImageUri(
    requester ? colorScheme === 'dark' ? require('@/assets/images/lucidity-mark-chalk.png') : require('@/assets/images/lucidity-mark-ink.png')
      : agent ? commentAgentAsset(agent.provider, colorScheme === 'dark') : null,
  );
  const avatarLocalUri = useRemoteImageUri(agent ? null : avatarUrl);
  return (
    <VStack
      spacing={0}
      alignment="leading"
      modifiers={[
        deleteDisabled(!deletable), frame({ maxWidth: Infinity, alignment: 'leading' }),
        background(colorScheme === 'dark' ? '#1C1C1E' : '#FFFFFF'),
        clipShape('roundedRectangle', 11), padding({ all: 1 }),
        background(colorScheme === 'dark' ? '#48484A' : '#D1D1D6', shapes.roundedRectangle({ cornerRadius: 12 })),
      ]}>
      <HStack spacing={6} modifiers={[
        frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ leading: 12, trailing: 4 }),
        background(colorScheme === 'dark' ? '#252528' : '#F2F2F7'),
      ]}>
        {agent && agentLogoUri ? (
          <Image
            uiImage={agentLogoUri}
            modifiers={[
              resizable(),
              ...(requester ? [frame({ width: 16, height: 16 })] : []),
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
            lineLimit(1),
            ...(onPressAuthor && !requester
              ? [contentShape(shapes.rectangle()), onTapGesture(onPressAuthor)]
              : []),
          ]}>
          {requester ? 'Lucid' : displayName}
        </Text>
        <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY), font({ size: 12 }), lineLimit(1), fixedSize({ horizontal: true, vertical: false })]}>
          {formatRelativeTime(comment.createdAt)}
        </Text>
        <Spacer />
        <Menu modifiers={[accessibilityLabel('Comment actions')]} label={
          <Image systemName="ellipsis" size={18} color={MENU_VALUE_GRAY}
            modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
        }>
          <Section title={commentAttributionDetails(comment).join('\n')}>
            <ShareLink item={taskShareUrl({ taskId: comment.taskId, commentId: comment.id })}
              modifiers={[disabled(!canShareTask({ taskId: comment.taskId, commentId: comment.id }))]}>
              <HStack><Image systemName="square.and.arrow.up" /><Text>Share comment</Text></HStack>
            </ShareLink>
            {deletable && onDelete ? <Button label="Delete comment" systemImage="trash" onPress={onDelete} /> : null}
            <Button label="Report comment" systemImage="flag" onPress={() => openContentReport('comment', comment.id)} />
          </Section>
        </Menu>
      </HStack>
      <Divider />
      <VStack alignment="leading" spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ all: 12 })]}>
      {requester ? <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY), font({ size: 12 }), lineLimit(),
        fixedSize({ horizontal: false, vertical: true }), padding({ bottom: 8 })]}>{requester}</Text> : null}
      {comment.replyToId ? <Button label="View replied comment" onPress={() => useSheetStore.setState({ commentFocus: { taskId: comment.taskId, commentId: comment.replyToId! } })} modifiers={[buttonStyle('borderless'), frame({ minHeight: 44 })]} /> : null}
      {/* Full markdown — headings/lists/code-blocks/inline — via the native renderer. */}
      {comment.mentions?.length ? <MentionCommentBody comment={comment} dark={colorScheme === 'dark'} /> : <MarkdownView content={comment.content} dark={colorScheme === 'dark'} />}
      {comment.lucidInvocation ? <LucidCommentStatus comment={comment} /> : null}
      </VStack>
    </VStack>
  );
}

function TaskTimeline({ taskId, readOnly, onHeadingLayout }: {
  taskId: string;
  readOnly: boolean;
  onHeadingLayout?: (layout: { y: number }) => void;
}) {
  const { user } = useUser();
  const comments = useComments(taskId);
  const activity = useTaskActivity(taskId);
  const me = useMe();
  const { deleteComment } = useUndoableDeleteComment();
  const router = useRouter();
  const userName = user?.username || user?.fullName?.toLowerCase().replace(/\s+/g, '') || 'you';
  const list = taskTimeline(comments.data ?? [], activity.data?.pages.flatMap(page => page.events) ?? []);
  return <Section>
    <VStack alignment="leading" spacing={10} modifiers={[
      listRowBackground('transparent'), listRowSeparator('hidden'),
      ...(onHeadingLayout ? [onGeometryChange(onHeadingLayout)] : []),
    ]}>
      <Text modifiers={[font({ size: 17, weight: 'semibold' })]}>Activity</Text>
    </VStack>
    {comments.isPending ? <Text>{comments.fetchStatus === 'paused' ? 'Connect to load comments.' : 'Loading comments…'}</Text> : null}
    {comments.isError ? <Button label="Couldn’t load comments. Retry" onPress={() => void comments.refetch()} /> : null}
    {activity.isPending ? <Text>{activity.fetchStatus === 'paused' ? 'Connect to load changes.' : 'Loading changes…'}</Text> : null}
    {activity.isError ? <Button label="Couldn’t load changes. Retry" onPress={() => void activity.refetch()} /> : null}
    {activity.hasNextPage ? <Button label={activity.isFetchingNextPage ? 'Loading earlier changes…' : 'Load earlier changes'}
      onPress={() => void activity.fetchNextPage()} modifiers={[disabled(activity.isFetching)]} /> : null}
    {comments.isSuccess && activity.isSuccess && !list.length ? <Text>No activity yet.</Text> : null}
    {list.map((entry, index) => <TaskTimelineRow key={entry.id} last={index === list.length - 1} comment={entry.kind === 'comment'} event={entry.kind === 'event' ? entry.event : undefined}>
      {entry.kind === 'comment' ? <CommentRow comment={entry.comment}
        displayName={commentAuthorName(entry.comment, userName)} avatarUrl={entry.comment.authorAvatarUrl ?? null}
        deletable={!readOnly && entry.comment.userId === me.data?.id}
        onDelete={() => deleteComment(taskId, entry.comment.id)}
        onPressAuthor={entry.comment.authorHandle ? () => router.push(`/profile/${entry.comment.authorHandle}`) : undefined} />
        : <TaskActivityRow event={entry.event} />}
    </TaskTimelineRow>)}
  </Section>;
}

/**
 * Adapts the shared {@link TaskComposer} to the sheet's "Add Subtask"/"Add Comment"
 * actions — maps the entered text to the right mutation. Only mounted while `mode`
 * is set.
 */
function Composer({
  replyToId,
  mode,
  task,
  onClose,
}: {
  mode: 'subtask' | 'comment';
  replyToId?: string;
  task: Task;
  onClose: () => void;
}) {
  const createTask = useCreateTask();
  const createComment = useCreateComment();

  const handleSubmit = async (v: string) => {
    if (mode === 'subtask') {
      await createTask.mutateAsync({
        ...splitTaskInput(v),
        projectId: task.projectId,
        parentTaskId: task.id,
        status: 'pending',
        priority: 500,
      });
    } else {
      await createComment.mutateAsync({ taskId: task.id, content: v, replyToId });
    }
  };

  return (
    <TaskComposer
      placeholder={mode === 'subtask' ? 'Add subtask…' : replyToId ? 'Reply to this comment…' : 'Add comment…'}
      mentionTaskId={mode === 'comment' ? task.id : undefined}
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
 * 3.3a options (Project/Milestone/Repeat/Priority menus). Still to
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
function TaskSheetLevel({ depth, fullPage = false, pageWidth = 0 }: { depth: number; fullPage?: boolean; pageWidth?: number }) {
  // Both iPad orientations keep the sidebar. Narrow multitasking windows expose
  // the same properties through an explicit toggle instead of squeezing the text.
  const [showProperties, setShowProperties] = React.useState(false);
  const hasSidebar = fullPage && pageWidth >= 700;
  const PropertyRow = fullPage ? SidebarOptionRow : MenuRow;
  const { colorScheme } = useColorScheme();
  const lucidMarkUri = useBundledImageUri(
    colorScheme === 'dark'
      ? require('@/assets/images/lucidity-mark-chalk.png')
      : require('@/assets/images/lucidity-mark-ink.png'),
  );

  const isPresented = useSheetStore((s) => s.isPresented);
  const taskStack = useSheetStore((s) => s.taskStack);
  const commentFocus = useSheetStore((s) => s.commentFocus);
  const clearCommentFocus = useSheetStore((s) => s.clearCommentFocus);
  const closeSheet = useSheetStore((s) => s.closeSheet);
  const onDismissed = useSheetStore((s) => s.onDismissed);
  const drillDown = useSheetStore((s) => s.drillDown);
  const updateTaskAt = useSheetStore((s) => s.updateTaskAt);
  const popToDepth = useSheetStore((s) => s.popToDepth);

  // The stack entry is a snapshot taken at openSheet/drillDown time — it identifies WHICH
  // task this level shows, but it can go stale (e.g. the #number the server assigns on
  // create lands in the ['tasks'] cache, not here).
  const stackTask = depth < taskStack.length ? taskStack[depth] : null;
  const [activityEntry, setActivityEntry] = React.useState<{ taskId?: string; visible: boolean }>({ visible: false });
  const activityGeometry = React.useRef<{
    taskId?: string; scrollY: number; viewportBottom?: number; headingY?: number; headingScrollY: number;
  }>({ scrollY: 0, headingScrollY: 0 });
  const updateActivityGeometry = React.useCallback((patch: Partial<typeof activityGeometry.current>, headingY?: number) => {
    const previous = activityGeometry.current.taskId === stackTask?.id
      ? activityGeometry.current : { taskId: stackTask?.id, scrollY: 0, headingScrollY: 0 };
    const next = { ...previous, ...patch };
    if (headingY !== undefined) {
      next.headingY = headingY;
      next.headingScrollY = next.scrollY;
    }
    activityGeometry.current = next;
    // Keep tracking after List recycles the heading above the viewport. The
    // entry disappears again before returning to the description/properties.
    const visible = next.headingY !== undefined && next.viewportBottom !== undefined
      && next.headingY + next.headingScrollY - next.scrollY < next.viewportBottom - 64;
    setActivityEntry(current => current.taskId === stackTask?.id && current.visible === visible
      ? current : { taskId: stackTask?.id, visible });
  }, [stackTask?.id]);
  const handleActivityViewportLayout = React.useCallback(({ y, height }: { y: number; height: number }) => {
    updateActivityGeometry({ viewportBottom: y + height });
  }, [updateActivityGeometry]);
  const handleActivityHeadingLayout = React.useCallback(({ y }: { y: number }) => {
    updateActivityGeometry({}, y);
  }, [updateActivityGeometry]);
  const [titleScroll, setTitleScroll] = React.useState<{ taskId?: string; compact: boolean }>({ compact: false });
  const compactTitle = titleScroll.taskId === stackTask?.id && titleScroll.compact;
  const titleScrollModifier = useScrollGeometryChange(({ contentOffsetY }) => {
    if (!fullPage) updateActivityGeometry({ scrollY: contentOffsetY });
    setTitleScroll(previous => {
      const wasCompact = previous.taskId === stackTask?.id && previous.compact;
      // Separate thresholds prevent the changing header height from flickering
      // between layouts. Restore the full title when returning to the top.
      const compact = wasCompact ? contentOffsetY > 8 : contentOffsetY > 96;
      if (previous.taskId === stackTask?.id && compact === previous.compact) return previous;
      return { taskId: stackTask?.id, compact };
    });
  });
  // This level's sheet is presented once the stack has reached (or passed) it.
  const presented = isPresented && taskStack.length > depth;
  const router = useRouter();

  // Source data globally (replaces the per-screen props). Auto-close if the open
  // task disappears from the list (deleted elsewhere). Scoped to the open task's own
  // project, which is where its subtasks live too, and not fetched at all with no sheet up.
  const detail = useTaskDetail(stackTask?.id, taskSyncEnabled);
  const taskList = useTasks(
    { projectId: detail.data?.projectId ?? stackTask?.projectId ?? null },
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
    () => (stackTask ? (detail.data ?? allTasks.find((t) => t.id === stackTask.id) ?? stackTask) : null),
    [stackTask, allTasks, detail.data]
  );

  // After `task` above, not before — `.find` runs immediately, so reading `task`
  // any earlier is a TDZ crash that typecheck can't see through the closure.
  const taskProject = allProjects.find((p) => p.id === task?.projectId);
  const numberLabel = task ? taskNumberLabel(task, taskProject?.key) : null;
  const assignees = useAssignees(taskProject);

  const { data: milestones = [] } = useMilestones(task?.projectId ?? null);

  // View-access projects are read-only: gate every edit affordance in the sheet.
  // Inbox / no-project tasks are your own, so never read-only. (The server also
  // 403s writes for viewers — this just keeps the UI honest.)
  const readOnly = !!task && !canEditSheetTask(task, taskProject);
  const goals = useTaskGoals(task?.id, readOnly);

  // Stable per (allTasks, task.id) so SubtaskSection's local order isn't resynced
  // (and a live drag clobbered) on unrelated re-renders.
  const subtasks = React.useMemo(
    () => (task ? getSubtasks(allTasks, task.id) : []),
    [allTasks, task?.id]
  );

  const taskRemoved = taskSyncEnabled ? detail.isSuccess && detail.data === null : taskListConfirmsRemoval(task?.id, taskList);
  React.useEffect(() => {
    if (taskRemoved) {
      // The task at this level vanished (deleted here or elsewhere): pop this level
      // back to its parent, or close the whole sheet if this is the root.
      if (depth === 0) closeSheet();
      else popToDepth(depth);
    }
  }, [taskRemoved, depth, closeSheet, popToDepth]);

  // While a title/description field is focused, the Lucid button becomes a
  // "Done" button that blurs the field (the explicit save affordance for the
  // multiline notes, which can't submit on Enter). blurFieldRef holds the focused
  // field's blur fn.
  const [isEditingText, setIsEditingText] = React.useState(false);
  // The title is tap-to-edit so it can show the task number inline after the text in its
  // read-only display state; tapping swaps in the auto-focused field.
  const [editingTitle, setEditingTitle] = React.useState(false);
  // The description is likewise tap-to-edit: rendered markdown when read-only, raw markdown
  // in the same body font while editing.
  const [editingDesc, setEditingDesc] = React.useState(false);
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);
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

  const updateTask = useUpdateTask();
  const handleUpdateField = React.useCallback(
    async (data: Partial<UpdateTask>): Promise<boolean> => {
      if (!task || readOnly) return false;
      if (!taskSyncEnabled) updateTaskAt(depth, { ...task, ...data } as Task);
      try {
        const updated = await updateTask.mutateAsync({ id: task.id, data });
        if (useSheetStore.getState().taskStack[depth]?.id === updated.id)
          updateTaskAt(depth, updated);
        return true;
      } catch {
        // The mutation reports the error. Keep the native text draft available for retry.
        return false;
      }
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

  const handoff = () => {
    if (!task || readOnly || isEditingText || updateTask.isPending) return;
    closeSheet();
    router.push({
      pathname: '/(tabs)/(code)/task-handoff',
      params: { taskId: task.id },
    } as unknown as Href);
  };

  // Circular header actions keep a full touch target around the smaller glyphs.
  const circleGlass = [
    buttonStyle('plain'),
    frame({ width: 44, height: 44 }),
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
  // Same footprint as the other header button so the status pill stays centered.
  const circleBlue = [
    buttonStyle('plain'),
    frame({ width: 44, height: 44 }),
    glassEffect({
      glass: { variant: 'regular', interactive: true, tint: ICON_BLUE },
      shape: 'circle',
    }),
  ];

  // Shared group modifiers applied to each sheet level (root sheet + the stacked child
  // sheet) so both present identically.
  const sheetGroupModifiers = [
    frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
    // Children already provide native list margins or their own horizontal padding.
    padding({ top: 28 }),
    presentationDetents(commentFocus?.taskId === task?.id ? ['large'] : ['medium', 'large']),
    presentationDragIndicator('visible'),
    interactiveDismissDisabled(updateTask.isPending),
  ];

  const taskProperties = task ? (<>
    {fullPage ? <Section>
      <VStack alignment="leading" spacing={8}>
        <Text modifiers={[font({ size: 13 }), foregroundStyle(MENU_VALUE_GRAY)]}>Status</Text>
        <StatusPill status={task.status} onStatusChange={status => handleUpdateField({ status })} readOnly={readOnly} />
      </VStack>
    </Section> : null}
    <Section>
      <PropertyRow
        readOnly={readOnly || updateTask.isPending}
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
        <PropertyRow
          readOnly={readOnly || updateTask.isPending}
          icon="person"
          label="Assignee"
          value={
            task.assignee?.name ?? assignees.find((a) => a.id === task.assigneeId)?.name ?? (task.assigneeId ? 'Assigned' : 'Anyone')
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

      <PriorityRow
        layout={fullPage ? 'stacked' : 'inline'}
        priority={task.priority}
        readOnly={readOnly}
        onCommit={(priority) => handleUpdateField({ priority })}
      />
      {formatCapturedDueDate(task) ? <Text>{formatCapturedDueDate(task)!.label}</Text> : null}
      {/* Due date — single row: Add when empty, picker + clear when set */}
      {task.dueDate ? (
        <HStack spacing={8} modifiers={[disabled(readOnly || updateTask.isPending)]}>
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
        <HStack spacing={8} modifiers={[disabled(readOnly || updateTask.isPending)]}>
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

      {!fullPage ? <Button onPress={() => setDetailsExpanded(open => !open)} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={8} modifiers={[frame({ minHeight: 44, maxWidth: Infinity }), contentShape(shapes.rectangle())]}>
          <VStack alignment="leading" spacing={2}>
            <Text>{detailsExpanded ? 'Fewer details' : 'More details'}</Text>
            {!detailsExpanded ? <Text modifiers={[font({ size: 12 }), foregroundStyle(MENU_VALUE_GRAY), fixedSize({ horizontal: false, vertical: true })]}>Milestone, goal, parent, repeat, reminder</Text> : null}
          </VStack>
          <Spacer />
          <Image systemName={detailsExpanded ? 'chevron.up' : 'chevron.down'} size={13} color={MENU_VALUE_GRAY} />
        </HStack>
      </Button> : null}
    </Section>
    {fullPage || detailsExpanded ? <>
      <Section>
        {task.projectId ? (
          <PropertyRow
            readOnly={readOnly || updateTask.isPending}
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

        <PropertyRow
          icon="target"
          label="Goal"
          value={goals.value}
          selection={goals.selection}
          options={goals.options}
          onSelect={goals.toggle}
          readOnly={goals.disabled || updateTask.isPending}
        />

        {/* Parent task — native Menu (lists valid parents; None detaches) */}
        <PropertyRow
          readOnly={readOnly || updateTask.isPending}
          icon="arrow.up.left"
          label="Parent"
          value={allTasks.find((t) => t.id === task.parentTaskId)?.title ?? 'None'}
          selection={task.parentTaskId ?? PARENT_NONE}
          options={parentOptions}
          onSelect={(value) => handleParentChange(value === PARENT_NONE ? null : value)}
        />
        {task.dueDate ? (
          <PropertyRow
            readOnly={readOnly || updateTask.isPending}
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

        <TaskReminderRows task={task} readOnly={readOnly} onUpdate={handleUpdateField} />
      </Section>
    {task.recurringFrequency || task.recurrenceVersion ? <TaskRecurrenceSection key={task.id} task={task} readOnly={readOnly} /> : null}

    </> : null}

  </>) : null;

  // Share task controls across presentations. iPad shows the current stack entry in
  // one page; iPhone keeps one native sheet per level.
  const canShowCommentEntry = !!task && !fullPage && !readOnly && !composeMode && !isEditingText && commentFocus?.taskId !== task.id;
  const showCommentEntry = canShowCommentEntry && activityEntry.taskId === task?.id && activityEntry.visible;
  const fullContent = (
    <VStack spacing={12}>
      {/* iPhone keeps its sheet header; iPad has explicit page navigation. */}
      <HStack spacing={8} modifiers={[padding({ horizontal: fullPage ? 16 : 14, top: fullPage ? 8 : 0 })]}>
        {fullPage ? <>
          <Button onPress={closeSheet} modifiers={[...circleGlass, accessibilityLabel('Close task'), disabled(isEditingText || !!composeMode || updateTask.isPending)]}>
            <Image systemName="xmark" size={18} modifiers={[frame({ width: 44, height: 44 })]} />
          </Button>
          {depth > 0 ? <Button label="Back to parent task" systemImage="chevron.left" onPress={() => popToDepth(depth)} modifiers={[buttonStyle('borderless'), disabled(isEditingText || !!composeMode || updateTask.isPending)]} /> : null}
        </> : null}
        {task ? (
          <ShareLink item={taskShareUrl({ taskId: task.id })} subject={task.title} message={task.title}
            modifiers={[...circleGlass, accessibilityLabel('Share task'), hidden(isEditingText), disabled(isEditingText || updateTask.isPending || !canShareTask({ taskId: task.id }))]}>
            <Image systemName="square.and.arrow.up" size={19}
              modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
          </ShareLink>
        ) : null}
        <Spacer />
        {task && !fullPage ? (
          <StatusPill
            status={task.status}
            onStatusChange={(status) => handleUpdateField({ status })}
            readOnly={readOnly}
          />
        ) : null}
        <Spacer />
        {fullPage && !hasSidebar ? <Button label={showProperties ? 'Hide properties' : 'Properties'} onPress={() => setShowProperties(value => !value)} modifiers={[buttonStyle('borderless')]} /> : null}
        {fullPage && task ? <Menu label={<Image systemName="ellipsis" size={20} modifiers={[frame({ width: 44, height: 44 })]} />} modifiers={[...circleGlass, accessibilityLabel('Task actions')]}>
          <Button label="Report task" onPress={() => openContentReport('task', task.id)} />
          {!readOnly ? <Button label="Delete task" role="destructive" onPress={handleDeleteTask} modifiers={[disabled(isEditingText || !!composeMode || updateTask.isPending)]} /> : null}
        </Menu> : null}
        {isEditingText ? (
          // Blue interactive glass gives text editing a clear save
          // affordance. See circleBlue above for why it's glass, not a flat fill.
          <Button onPress={() => blurFieldRef.current?.()} modifiers={[...circleBlue, accessibilityLabel('Save task text')]}>
            <Image systemName="checkmark" size={18} color="#FFFFFF" modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
          </Button>
        ) : (
          <Button onPress={handoff}
            modifiers={[...circleGlass, accessibilityLabel('Work on task with Lucid'), disabled(!task || readOnly || updateTask.isPending)]}>
            <HStack modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}>
              {lucidMarkUri ? (
                <Image uiImage={lucidMarkUri} modifiers={[resizable(), frame({ width: 21, height: 21 })]} />
              ) : <Spacer modifiers={[frame({ width: 21, height: 21 })]} />}
            </HStack>
          </Button>
        )}
      </HStack>

      <HStack alignment="top" spacing={0} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
      <VStack spacing={12} modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity }),
        animation(Animation.easeInOut({ duration: 0.28 }), compactTitle),
      ]}>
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
          // a rename from Fast AI or another device left the old title here.
          <Text
            key={`${task.title}|${task.projectId ?? ''}|${numberLabel ?? ''}`}
            modifiers={[
              font({ size: compactTitle ? 17 : 22, weight: 'semibold' }),
              // Keep the modifier chain stable so the title can animate in place.
              compactTitle ? lineLimit(2) : lineLimit(),
              multilineTextAlignment('leading'),
              frame({ maxWidth: Infinity, alignment: 'leading' }),
              padding({ leading: 16, trailing: 16, top: 8, bottom: -8 }),
              contentShape(shapes.rectangle()),
              onTapGesture(() => {
                if (!readOnly) setEditingTitle(true);
              }),
            ]}>
            <Text>{task.title}</Text>
            {numberLabel ? (
              <Text
                modifiers={[
                  foregroundStyle(MENU_VALUE_GRAY),
                  font({ size: 15, weight: 'regular' }),
                ]}>
                {`  ${numberLabel}`}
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

      {/* Keep the composer and undo bar over the scrolling content. The list uses
          the sheet's own background so there is no solid color seam below the title. */}
      <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
        {task ? (commentFocus?.taskId === task.id ? (
          <FocusedCommentView key={commentFocus.commentId} taskId={task.id} commentId={commentFocus.commentId}
              scheme={colorScheme === 'dark' ? 'dark' : 'light'} onDetails={clearCommentFocus}
              onReply={readOnly ? undefined : addComment} />
        ) : (
          <List modifiers={[
            listStyle('insetGrouped'), scrollDismissesKeyboard('interactively'), scrollContentBackground('hidden'),
            ...(titleScrollModifier ? [titleScrollModifier] : []),
            // eslint-disable-next-line react-hooks/refs -- Registers a native event handler; it reads measurements only when the event fires.
            ...(!fullPage ? [onGeometryChange(handleActivityViewportLayout)] : []),
          ]}>
            {/* Description lives in the scrollable list (not pinned) so a long note
                    scrolls away instead of hogging the top of the sheet. Tap-to-edit: the
                    rendered markdown shows read-only; tapping swaps in a body-text field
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
                modifiers={[textFieldStyle('plain'), font({ size: 17 })]}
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

            {!fullPage ? taskProperties : null}
            {fullPage && !hasSidebar && showProperties ? taskProperties : null}

            <TaskTimeline key={task.id} taskId={task.id} readOnly={readOnly}
              onHeadingLayout={fullPage ? undefined : handleActivityHeadingLayout} />
            {fullPage && !readOnly && !composeMode ? <Section>
              <Button onPress={addComment} modifiers={[buttonStyle('plain'), accessibilityLabel('Write a comment…'), listRowBackground('transparent'), listRowSeparator('hidden')]}>
                <VStack alignment="leading" spacing={12} modifiers={[
                  frame({ minHeight: 100, maxWidth: Infinity, alignment: 'topLeading' }), padding({ all: 14 }),
                  background(colorScheme === 'dark' ? '#1C1C1E' : '#FFFFFF'),
                  clipShape('roundedRectangle', 11), padding({ all: 1 }),
                  background(colorScheme === 'dark' ? '#48484A' : '#D1D1D6', shapes.roundedRectangle({ cornerRadius: 12 })),
                  contentShape(shapes.rectangle()),
                ]}>
                  <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>Add a comment</Text>
                  <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>Write a comment…</Text>
                </VStack>
              </Button>
            </Section> : null}

            {/* iPad exposes these actions in the toolbar menu. */}
            {!fullPage ? <Section>
              <HStack spacing={12} modifiers={[
                // Leave room for each button's corners inside the grouped section's mask.
                listRowInsets({ top: 8, bottom: 8, leading: 4, trailing: 4 }),
                listRowBackground('transparent'), listRowSeparator('hidden'),
              ]}>
                <Button onPress={() => openContentReport('task', task.id)} modifiers={[buttonStyle('plain')]}>
                  <Text modifiers={[
                    foregroundStyle(ICON_BLUE), padding({ horizontal: 12 }), frame({ minHeight: 44, maxWidth: Infinity }),
                    background(colorScheme === 'dark' ? '#2C2C2E' : '#F2F2F7', shapes.roundedRectangle({ cornerRadius: 12 })),
                    contentShape(shapes.rectangle()),
                  ]}>Report task</Text>
                </Button>
                {!readOnly ? <Button onPress={handleDeleteTask} role="destructive" modifiers={[buttonStyle('plain')]}>
                  <Text modifiers={[
                    foregroundStyle(DESTRUCTIVE_RED), padding({ horizontal: 12 }), frame({ minHeight: 44, maxWidth: Infinity }),
                    background(colorScheme === 'dark' ? '#2C2C2E' : '#F2F2F7', shapes.roundedRectangle({ cornerRadius: 12 })),
                    contentShape(shapes.rectangle()),
                  ]}>Delete Task</Text>
                </Button> : null}
              </HStack>
            </Section> : null}
            {canShowCommentEntry ? <Spacer modifiers={[
              frame({ height: 64 }), listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
              listRowBackground('transparent'), listRowSeparator('hidden'),
            ]} /> : null}
          </List>
        )) : null}

        {/* The glass entry floats over the list; the final spacer lets the last
            row scroll clear of it without creating a fixed opaque footer. */}
        <VStack spacing={8}>
          <NativeUndoBar />

          {showCommentEntry ? (
            <Button onPress={addComment} modifiers={[buttonStyle('plain'), padding({ horizontal: 16 })]}>
              <HStack spacing={10} modifiers={[frame({ minHeight: 44, maxWidth: Infinity, alignment: 'leading' }), padding({ horizontal: 16 }), contentShape(shapes.rectangle()), glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'capsule' })]}>
                <Image systemName="bubble.left" size={18} color={MENU_VALUE_GRAY} />
                <Text modifiers={[foregroundStyle(MENU_VALUE_GRAY)]}>Write a comment…</Text>
                <Spacer />
              </HStack>
            </Button>
          ) : null}
          {task && composeMode ? (
            <Composer key={composeMode} replyToId={commentFocus?.taskId === task.id ? commentFocus.commentId : undefined} mode={composeMode} task={task} onClose={closeComposer} />
          ) : null}
        </VStack>
      </ZStack>
      </VStack>
      {hasSidebar ? <>
        <Divider />
        <VStack alignment="leading" spacing={8} modifiers={[frame({ width: Math.min(360, Math.max(300, pageWidth * 0.32)), maxHeight: Infinity })]}>
          <Text modifiers={[font({ size: 17, weight: 'semibold' }), padding({ horizontal: 20, top: 12 })]}>Properties</Text>
          <List modifiers={[listStyle('plain'), scrollContentBackground('hidden'), scrollDismissesKeyboard('interactively')]}>
            {taskProperties}
          </List>
        </VStack>
      </> : null}
      </HStack>
    </VStack>
  );

  if (fullPage) return fullContent;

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
        <VStack spacing={0}>
          {task ? fullContent : null}

          {/* Recurse: the next stack entry presents as a sheet on top of this one.
              Its zero-height anchor also needs zero stack spacing so the List reaches
              the sheet's bottom safe area. Only mounted while this level has a task. */}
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

/** iPad uses one full-screen presentation; drilling into subtasks stays within it. */
function IPadTaskPage() {
  const { colorScheme } = useColorScheme();
  const { width } = useWindowDimensions();
  const [pageWidth, setPageWidth] = React.useState(width);
  const isPresented = useSheetStore(state => state.isPresented);
  const taskStack = useSheetStore(state => state.taskStack);
  const closeSheet = useSheetStore(state => state.closeSheet);
  const onDismissed = useSheetStore(state => state.onDismissed);
  const depth = Math.max(0, taskStack.length - 1);
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  return (
    <Modal visible={isPresented} presentationStyle="fullScreen" animationType="slide"
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onRequestClose={closeSheet} onDismiss={onDismissed}>
      <View style={{ flex: 1, backgroundColor: scheme === 'dark' ? '#000000' : '#FFFFFF' }} onLayout={event => setPageWidth(event.nativeEvent.layout.width)}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <TaskSheetLevel key={taskStack[depth]?.id ?? 'empty'} depth={depth} fullPage pageWidth={pageWidth} />
        </Host>
      </View>
    </Modal>
  );
}

/** Shared task entry point: a full page on iPad, stacked native sheets on iPhone. */
export function GlobalTaskSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  if (Platform.OS === 'ios' && Platform.isPad) return <IPadTaskPage />;
  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <TaskSheetLevel depth={0} />
    </Host>
  );
}
