import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useLocalTasks, useLocalCreateTask, useLocalUpdateTask, useLocalToggleTask, useLocalDeleteTask, useLocalReorderTasks, useLocalProjectTaskCounts, useLocalTaskSearch } from './useLocalTasks';
import { createCaptureContext, displayTaskDueDate } from '@lucidity/shared';
import { Alert } from 'react-native';
import { useToastStore } from '@/stores/toastStore';
import { localCalendarDate, deviceTimeZone } from '@/lib/recurrenceDisplay';
import { taskCompletion, type TaskCompletion } from '@/lib/taskCompletion';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { tasksApi } from '@/api/tasks';
import { cancelTaskReminder, reconcileSavedTaskReminder } from '@/lib/notifications';
import { pendingTaskDeletions } from '@/lib/pendingTaskDeletions';
import {
  cancelTaskFetches,
  findTask,
  insertTask,
  invalidateTasks,
  patchTasks,
  restoreTasks,
  snapshotTasks,
  taskListKey,
  taskKey,
} from '@/hooks/taskCache';
import type { TaskFilter } from '@/api/tasks';
import type { CreateTask, UpdateTask, Task } from '@lucidity/shared';

// In-flight create POSTs keyed by the client-generated task id. A task is editable the
// instant it's created (optimistically), but its row doesn't exist on the server until the
// POST lands — so a write fired during that window must wait for the create, or it 404s.
const pendingTaskCreates = new Map<string, Promise<unknown>>();

// Run `op` only after any in-flight create for `id` has settled, so updates/toggles/deletes
// are ordered after the create that produced the row. If the create rejected, this rejects
// too (the row never existed), so the dependent write rolls back instead of 404ing.
async function afterPendingCreate<T>(id: string, op: () => Promise<T>): Promise<T> {
  const pending = pendingTaskCreates.get(id);
  if (pending) await pending;
  return op();
}

/**
 * The tasks in one scope. The filter is required: every screen says what it is about, and
 * nothing asks for the whole table any more.
 */
function useRemoteTasks(filter: TaskFilter, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: taskListKey(filter),
    queryFn: () => tasksApi.list(filter),
    enabled: options?.enabled ?? true,
    // Hide tasks awaiting a confirmed server delete, so a refetch during the undo window
    // doesn't resurrect them (see pendingTaskDeletions / useUndoableDeleteTask).
    select: (tasks) => tasks.filter((t) => !pendingTaskDeletions.has(t.id)),
  });
}

function useRemoteCreateTask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateTask) => {
      const promise = tasksApi.create(data);
      // Track the POST by its (client-generated) id so writes fired before it lands wait
      // for it (see afterPendingCreate). data.id is set in onMutate, which runs first.
      const id = data.id;
      if (id) {
        pendingTaskCreates.set(id, promise);
        void promise
          .catch(() => {})
          .finally(() => {
            if (pendingTaskCreates.get(id) === promise) pendingTaskCreates.delete(id);
          });
      }
      return promise;
    },
    onMutate: async (newTask) => {
      // Generate a stable client UUIDv7 and stamp it onto the variables so the POST body,
      // this optimistic row, and the saved row all share one id. (onMutate receives the
      // same object the mutationFn will send.) This is why an open task sheet survives the
      // create: the id never changes underneath it.
      if (!newTask.id) newTask.id = uuidv7();
      if (newTask.recurringFrequency && newTask.dueDate) {
        newTask.recurrenceTimeZone ??= deviceTimeZone();
        newTask.recurrenceAnchor ??= localCalendarDate(new Date(newTask.dueDate as string | number | Date));
        newTask.dueDate = new Date(`${newTask.recurrenceAnchor}T00:00:00Z`);
      }
      newTask.captureContext = createCaptureContext('app', newTask);

      // Cancel any outgoing refetches
      await cancelTaskFetches(queryClient);

      // Snapshot the previous value
      const previousTasks = snapshotTasks(queryClient);

      // Create optimistic task
      const optimisticTask: Task = {
        id: newTask.id,
        userId: 'temp-user',
        title: newTask.title,
        projectId: newTask.projectId ?? null,
        milestoneId: newTask.milestoneId ?? null,
        parentTaskId: newTask.parentTaskId ?? null,
        assigneeId: newTask.assigneeId ?? null,
        // Only a move creates these, so a brand new task has none.
        previousIdentifiers: [],
        description: newTask.description ?? null,
        status: newTask.status ?? 'pending',
        priority: newTask.priority ?? 500,
        position: null,
        taskNumber: null,
        completedAt: null,
        dueDate: newTask.dueDate ? new Date(newTask.dueDate as string | number | Date) : null,
        reminderAt: newTask.reminderAt ? new Date(newTask.reminderAt as string | number | Date) : null,
        recurringFrequency: newTask.recurringFrequency ?? null,
        reviewedAt: null,
        activeTimerStartedAt: null,
        totalElapsedSeconds: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Optimistically update the cache. Prepend so the new task lands at the top of
      // the list (matching the server's newest-first default order) instead of the
      // bottom, so it's immediately visible for editing.
      insertTask(queryClient, optimisticTask);

      // Return context with the snapshot
      return { previousTasks };
    },
    onSuccess: (task) => { void reconcileSavedTaskReminder(task); },
    onError: (_err, _newTask, context) => {
      // Rollback on error. The optimistic row is removed; if a sheet is open on it, the
      // sheet's own auto-close effect dismisses it (the id is gone from the list).
      if (context?.previousTasks) {
        restoreTasks(queryClient, context.previousTasks);
      }
    },
    onSettled: () => {
      // Always refetch to ensure consistency
      void invalidateTasks(queryClient);
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    },
  });
}

function useRemoteUpdateTask() {
  const queryClient = useQueryClient();
  type Variables = { id: string; data: UpdateTask; completion?: TaskCompletion };

  return useMutation({
    mutationFn: ({ id, data, completion }: Variables) =>
      afterPendingCreate(id, () => {
        if (completion) {
          if (completion.needsRefresh) throw new Error('Refresh this task before completing it.');
          return tasksApi.complete(id, completion.state, completion.occurrenceId);
        }
        return tasksApi.update(id, data);
      }),
    onMutate: async (variables) => {
      const { id, data } = variables;
      const current = findTask(queryClient, id) ?? queryClient.getQueryData<Task>(taskKey(id));
      if (current?.recurringFrequency && data.status === 'completed' && data.recurringFrequency !== null) {
        if (Object.entries(data).some(([key, value]) => key !== 'status' && value !== undefined)) {
          throw new Error('Save other changes before completing this occurrence.');
        }
        variables.completion = taskCompletion(current, id);
      }
      if (data.recurringFrequency && !current?.recurringFrequency) {
        data.recurrenceTimeZone ??= deviceTimeZone();
        const due = data.dueDate ?? (current && displayTaskDueDate(current));
        if (due) data.recurrenceAnchor ??= localCalendarDate(new Date(due));
      }
      if (current?.recurringFrequency && data.dueDate) {
        data.recurrenceAnchor ??= localCalendarDate(new Date(data.dueDate));
        data.dueDate = new Date(`${data.recurrenceAnchor}T00:00:00Z`);
      }
      await cancelTaskFetches(queryClient);
      const previousTasks = snapshotTasks(queryClient);

      // Optimistically update the task. Do NOT touch updatedAt: the server doesn't bump
      // it on update (schema is defaultNow() only, no $onUpdate), so faking a fresh
      // updatedAt makes the task sort to the top of any updatedAt-ordered list (the Search
      // "Recent" list) until the refetch reveals the unchanged value — it visibly jumps to
      // the top and drops back. Mirroring the server (leave updatedAt alone) keeps it put.
      patchTasks(queryClient, (tasks) =>
        tasks.map((task) => (task.id === id ? { ...task, ...data } : task))
      );

      return { previousTasks };
    },
    onSuccess: (updatedTask, { id, data }) => {
      patchTasks(queryClient, (rows) => rows.map((row) => row.id === id ? updatedTask : row));
      queryClient.setQueryData(taskKey(id), updatedTask);
      void reconcileSavedTaskReminder(updatedTask, 'reminderAt' in data || 'recurringReminder' in data);
    },
    onError: (error, _vars, context) => {
      if (context?.previousTasks) {
        restoreTasks(queryClient, context.previousTasks);
      }
      Alert.alert('Couldn’t update this task', error.message);
    },
    onSettled: () => {
      void invalidateTasks(queryClient);
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    },
  });
}

function useRemoteToggleTask() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (request: TaskCompletion) => afterPendingCreate(request.id, () => {
      if (request.needsRefresh) throw new Error('Refresh this task before completing it.');
      return tasksApi.complete(request.id, request.state, request.occurrenceId);
    }),
    onMutate: async (request) => {
      await cancelTaskFetches(queryClient);
      const previousTasks = snapshotTasks(queryClient);
      patchTasks(queryClient, (rows) => rows.map((task) => task.id === request.id
        ? { ...task, status: request.state, completedAt: request.state === 'completed' ? new Date() : null }
        : task));
      return { previousTasks };
    },
    onSuccess: async (task, request) => {
      // The API may advance a recurring task. Reconcile from that response, never the optimistic checkbox.
      patchTasks(queryClient, (rows) => rows.map((row) => row.id === task.id ? task : row));
      queryClient.setQueryData(taskKey(task.id), task);
      await reconcileSavedTaskReminder(task, false);
      if (request.occurrenceId && request.state === 'completed') {
        const date = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString([], { dateStyle: 'medium' });
        const next = task.dueDate ? ` · Next: ${date(new Date(task.dueDate).toISOString())}` : '';
        useToastStore.getState().showToast(`Completed ${request.occurrenceDate ? date(request.occurrenceDate) : 'occurrence'}${next}`, () => {
          void tasksApi.updateOccurrence(task.id, request.occurrenceId!, { state: 'pending' })
            .then(async ({ task: restored }) => {
              await reconcileSavedTaskReminder(restored, false);
              await invalidateTasks(queryClient);
            })
            .catch((error: Error) => Alert.alert('Couldn’t undo completion', error.message));
        });
      }
    },
    onError: (error, _request, context) => {
      if (context?.previousTasks) restoreTasks(queryClient, context.previousTasks);
      Alert.alert('Couldn’t update this task', error.message);
    },
    onSettled: () => {
      void invalidateTasks(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    },
  });
  const selected = (id: string) => taskCompletion(findTask(queryClient, id) ?? queryClient.getQueryData<Task>(taskKey(id)), id);
  return { ...mutation,
    mutate: (id: string) => mutation.mutate(selected(id)),
    mutateAsync: (id: string) => mutation.mutateAsync(selected(id)),
  };
}

function useRemoteDeleteTask() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => afterPendingCreate(id, () => tasksApi.delete(id)),
    onMutate: async (id) => {
      await cancelTaskFetches(queryClient);
      const previousTasks = snapshotTasks(queryClient);

      cancelTaskReminder(id);

      // Optimistically remove the task
      patchTasks(queryClient, (tasks) => tasks.filter((task) => task.id !== id));

      return { previousTasks };
    },
    onError: (_err, _id, context) => {
      if (context?.previousTasks) {
        restoreTasks(queryClient, context.previousTasks);
      }
    },
    onSettled: () => {
      void invalidateTasks(queryClient);
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] });
    },
  });
}

function useRemoteReorderTasks() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (taskIds: string[]) => tasksApi.reorder(taskIds),
    onSettled: () => {
      void invalidateTasks(queryClient);
    },
  });
}

/**
 * Root-task totals per project, keyed by project id (null being the Inbox).
 *
 * An aggregate from the server. The Projects screen and the Tasks screen's project tiles
 * each want a couple of numbers per project, and both used to load every task to count them.
 */
function useRemoteProjectTaskCounts() {
  return useQuery({ queryKey: ['taskCounts', 'byProject'], queryFn: projectTaskCounts });
}
export async function projectTaskCounts() {
  const rows = await tasksApi.countsByProject();
  return new Map(rows.map((r) => [r.projectId, { total: r.total, completed: r.completed }]));
}

/** Server-side task search. Empty query returns nothing without asking. */
function useRemoteTaskSearch(query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: ['taskSearch', q],
    queryFn: async () => (await tasksApi.search(q)).tasks,
    enabled: q.length > 0,
  });
}

export const useTasks = taskSyncEnabled ? useLocalTasks : useRemoteTasks;

export const useCreateTask = taskSyncEnabled ? useLocalCreateTask : useRemoteCreateTask;

export const useUpdateTask = taskSyncEnabled ? useLocalUpdateTask : useRemoteUpdateTask;

export const useToggleTask = taskSyncEnabled ? useLocalToggleTask : useRemoteToggleTask;

export const useDeleteTask = taskSyncEnabled ? useLocalDeleteTask : useRemoteDeleteTask;

export const useReorderTasks = taskSyncEnabled ? useLocalReorderTasks : useRemoteReorderTasks;

export const useProjectTaskCounts = taskSyncEnabled ? useLocalProjectTaskCounts : useRemoteProjectTaskCounts;

export const useTaskSearch = taskSyncEnabled ? useLocalTaskSearch : useRemoteTaskSearch;
