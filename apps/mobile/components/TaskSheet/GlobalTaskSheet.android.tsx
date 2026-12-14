import { useTaskDetail } from '@/hooks/useLocalTasks';
import { useTaskAgentRun } from '@/hooks/useTaskAgentRun';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import * as React from 'react';
import { splitTaskInput } from '@/lib/taskInput';
import {
  Column,
  Row,
  Host,
  ModalBottomSheet,
  type ModalBottomSheetRef,
} from '@expo/ui/jetpack-compose';
import {
  background,
  clip,
  fillMaxHeight,
  fillMaxWidth,
  height,
  size,
  Shapes,
} from '@expo/ui/jetpack-compose/modifiers';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import type { Task, UpdateTask } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useSheetStore } from '@/stores/sheetStore';
import { useToastStore } from '@/stores/toastStore';
import { useProjects } from '@/hooks/useProjects';
import { useAssigneeOptions } from '@/hooks/useAssignees';
import { useMilestones } from '@/hooks/useMilestones';
import { useMe } from '@/hooks/useMe';
import {
  useTasks,
  useUpdateTask,
  useToggleTask,
  useCreateTask,
  useReorderTasks,
} from '@/hooks/useTasks';
import { useUndoableDeleteTask } from '@/hooks/useUndoableDeleteTask';
import { useComments, useCreateComment, useUndoableDeleteComment } from '@/hooks/useComments';
import { useTaskActivity } from '@/hooks/useTaskActivity';
import { patchTasks, snapshotTasks, restoreTasks } from '@/hooks/taskCache';
import { canEditSheetTask, taskListConfirmsRemoval } from '@/lib/taskSheet';
import { HOST_SEED } from '@/lib/androidTheme';
import { TaskSheetContent } from './TaskSheetContent.android';
import { TASK_SHEET_COLORS } from './taskSheetTheme.android';

/** Expo UI's Android implementation uses Compose, with the same app hooks as iOS. */
export function GlobalTaskSheet() {
  const presented = useSheetStore((state) => state.isPresented);
  const root = useSheetStore((state) => state.taskStack[0]);
  const { colorScheme } = useColorScheme();
  if (!presented || !root) return null;
  return (
    <Host
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      pointerEvents="box-none"
      colorScheme={colorScheme}
      seedColor={HOST_SEED}>
      <AndroidTaskSheet key={root.id} rootId={root.id} />
    </Host>
  );
}

function AndroidTaskSheet({ rootId }: { rootId: string }) {
  const sheet = React.useRef<ModalBottomSheetRef>(null);
  const { colorScheme } = useColorScheme();
  const [editing, setEditing] = React.useState(false);
  const [closing, setClosing] = React.useState(false);
  const stack = useSheetStore((state) => state.taskStack);
  const task = stack.at(-1);
  const close = React.useCallback(async () => {
    if (closing) return;
    setClosing(true);
    try {
      await sheet.current?.hide();
    } finally {
      // A late dismiss callback must not clear a different task opened in the meantime.
      const state = useSheetStore.getState();
      if (state.taskStack[0]?.id === rootId) state.resetState();
    }
  }, [closing, rootId]);
  if (!task) return null;
  return (
    <ModalBottomSheet
      ref={sheet}
      skipPartiallyExpanded
      containerColor={TASK_SHEET_COLORS[colorScheme].background}
      contentColor={TASK_SHEET_COLORS[colorScheme].foreground}
      sheetGesturesEnabled={!editing && !closing}
      properties={{
        shouldDismissOnBackPress: !editing,
        shouldDismissOnClickOutside: !editing,
      }}
      onDismissRequest={() => {
        const state = useSheetStore.getState();
        if (state.taskStack[0]?.id === rootId) state.resetState();
      }}>
      <ModalBottomSheet.DragHandle>
        <Row
          horizontalArrangement="center"
          verticalAlignment="center"
          modifiers={[fillMaxWidth(), height(20)]}>
          <Column
            modifiers={[
              size(32, 4),
              clip(Shapes.RoundedCorner(2)),
              background(TASK_SHEET_COLORS[colorScheme].muted),
            ]}
          />
        </Row>
      </ModalBottomSheet.DragHandle>
      <TaskDetails
        key={`${stack.length}:${task.id}`}
        snapshot={task}
        depth={stack.length - 1}
        onClose={() => void close()}
        onEditingChange={setEditing}
      />
    </ModalBottomSheet>
  );
}

function TaskDetails({
  snapshot,
  depth,
  onClose,
  onEditingChange,
}: {
  snapshot: Task;
  depth: number;
  onClose: () => void;
  onEditingChange: (editing: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const detail = useTaskDetail(snapshot.id, taskSyncEnabled);
  const agentRun = useTaskAgentRun(snapshot.id);
  const list = useTasks({ projectId: detail.data?.projectId ?? snapshot.projectId ?? null });
  const projects = useProjects();
  const allTasks = list.data ?? [];
  const task = detail.data ?? allTasks.find((row) => row.id === snapshot.id) ?? snapshot;
  const project = projects.data?.find((row) => row.id === task.projectId);
  const assignees = useAssigneeOptions(project);
  const milestones = useMilestones(task.projectId);
  const comments = useComments(task.id);
  const commentFocus = useSheetStore((state) => state.commentFocus);
  const activity = useTaskActivity(task.id);
  const me = useMe();
  const update = useUpdateTask();
  const toggle = useToggleTask();
  const createTask = useCreateTask();
  const createComment = useCreateComment();
  const reorder = useReorderTasks();
  const { deleteTask } = useUndoableDeleteTask();
  const { deleteComment } = useUndoableDeleteComment();
  const [error, setError] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);
  const [busy, setBusy] = React.useState(false);
  const canEdit = canEditSheetTask(task, project);
  const undoVisible = useToastStore((state) => state.visible);
  const undoMessage = useToastStore((state) => state.message);
  const undo = useToastStore((state) => state.handleUndo);
  const undoLabel = useToastStore((state) => state.actionLabel);
  const drillDown = useSheetStore((state) => state.drillDown);
  const goBack = useSheetStore((state) => state.goBack);

  // Cached task fields are authoritative. A stack entry identifies the task and only
  // supplies a fallback while its scoped list is loading, not a second editable copy.
  const syncTask = (updated: Task) => {
    const state = useSheetStore.getState();
    if (state.taskStack[depth]?.id === updated.id) state.updateTaskAt(depth, updated);
  };
  const taskRemoved = taskSyncEnabled ? detail.isSuccess && detail.data === null : taskListConfirmsRemoval(task.id, list);
  React.useEffect(() => {
    if (busy || !taskRemoved) return;
    if (depth > 0) useSheetStore.getState().popToDepth(depth);
    else onClose();
  }, [taskRemoved, busy, depth, onClose]);

  const perform = async (operation: () => Promise<unknown>): Promise<boolean> => {
    if (!canEdit || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await operation();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.');
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const updateTask = (data: UpdateTask) =>
    perform(async () => {
      const updated = await update.mutateAsync({ id: task.id, data });
      syncTask(updated);
    });
  const moveSubtask = (id: string, direction: -1 | 1) => {
    const children = allTasks.filter((row) => row.parentTaskId === task.id);
    const index = children.findIndex((row) => row.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= children.length) return;
    [children[index], children[target]] = [children[target], children[index]];
    void perform(async () => {
      if (taskSyncEnabled) { await reorder.mutateAsync(children.map((row) => row.id)); return; }
      const previous = snapshotTasks(queryClient);
      const ranks = new Map(children.map((row, rank) => [row.id, rank]));
      patchTasks(queryClient, (rows) => {
        const ordered = rows
          .filter((row) => ranks.has(row.id))
          .sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
        let next = 0;
        return rows.map((row) => (ranks.has(row.id) ? ordered[next++] : row));
      });
      try {
        await reorder.mutateAsync(children.map((row) => row.id));
      } catch (failure) {
        restoreTasks(queryClient, previous);
        throw failure;
      }
    });
  };
  const removeTask = (id: string) => {
    if (!canEdit || busy) return;
    deleteTask(id);
    if (!taskSyncEnabled && id === task.id) {
      if (depth > 0) goBack();
      else onClose();
    }
  };

  return (
    <TaskSheetFrame>
      <TaskSheetContent
        focusCommentId={commentFocus?.taskId === task.id ? commentFocus.commentId : undefined}
        onCommentDetails={() => useSheetStore.getState().clearCommentFocus()}
        task={task}
        onCaptureUpdated={syncTask}
        allTasks={allTasks}
        projects={projects.data ?? []}
        assignees={assignees.assignees}
        milestones={milestones.data ?? []}
        comments={comments.data ?? []}
        activity={{
          events: activity.data?.pages.flatMap((page) => page.events) ?? [],
          loading: activity.isPending,
          offline: activity.fetchStatus === 'paused',
          error: activity.isError,
          hasMore: activity.hasNextPage,
          loadingMore: activity.isFetchingNextPage,
          onLoadMore: () => { if (!activity.isFetching) void activity.fetchNextPage(); },
          onRetry: () => void activity.refetch(),
        }}
        currentUserId={me.data?.id}
        dark={colorScheme === 'dark'}
        canEdit={canEdit}
        checkingAccess={!!task.projectId && projects.isPending}
        loading={list.isPending}
        commentsLoading={comments.isPending}
        commentsError={comments.isError}
        onRetryComments={() => void comments.refetch()}
        assigneesLoading={assignees.isLoading || assignees.isError}
        milestonesLoading={milestones.isPending || milestones.isError}
        busy={busy}
        error={
          error ??
          (list.isError ||
          projects.isError ||
          comments.isError ||
          activity.isError ||
          (task.projectId && (milestones.isError || assignees.isError))
            ? 'Some task details could not be loaded. Reopen the task to try again.'
            : null)
        }
        hasParent={depth > 0}
        undoMessage={undoVisible ? undoMessage : null}
        onUpdate={updateTask}
        onCreate={(mode, text, replyToId) =>
          perform(async () => {
            if (!text.trim()) throw new Error('Enter some text first.');
            if (mode === 'subtask')
              await createTask.mutateAsync({
                ...splitTaskInput(text),
                parentTaskId: task.id,
                projectId: task.projectId,
                status: 'pending',
                priority: 500,
              });
            else
              await createComment.mutateAsync({
                taskId: task.id,
                content: text.trim(),
                replyToId,
              });
          })
        }
        onToggleSubtask={(id) => {
          void perform(() => toggle.mutateAsync(id));
        }}
        onMoveSubtask={moveSubtask}
        onDeleteSubtask={removeTask}
        onDeleteComment={(id) => {
          if (
            canEdit &&
            !busy &&
            comments.data?.some((comment) => comment.id === id && comment.userId === me.data?.id)
          )
            deleteComment(task.id, id);
        }}
        onOpenSubtask={drillDown}
        onOpenAuthor={(handle) => {
          onClose();
          router.push(`/profile/${handle}`);
        }}
        onDelete={() => removeTask(task.id)}
        lucidAction={{ label: agentRun.label, highlighted: agentRun.highlighted, enabled: !busy && !agentRun.checking && (canEdit || !!agentRun.run) }}
        onLucid={() => {
          if (busy) return;
          if (agentRun.open(run => {
            onClose();
            router.push({ pathname: '/(tabs)/(code)', params: { repo: run.repoId, worker: run.workerId, computer: run.computerId } });
          }) || !canEdit) return;
          onClose();
          router.push({
            pathname: '/(tabs)/(code)/task-handoff',
            params: { taskId: task.id },
          } as unknown as Href);
        }}
        onBack={goBack}
        onClose={onClose}
        onUndo={undo}
        undoLabel={undoLabel}
        onEditingChange={onEditingChange}
      />
    </TaskSheetFrame>
  );
}

// A bounded native viewport lets LazyColumn scroll and gives the keyboard room to resize it.
function TaskSheetFrame({ children }: { children: React.ReactNode }) {
  return <Column modifiers={[fillMaxWidth(), fillMaxHeight(0.94)]}>{children}</Column>;
}
