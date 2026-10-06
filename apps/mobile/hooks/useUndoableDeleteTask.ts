import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useLocalUndoableDeleteTask } from './useLocalUndoableDeleteTask';
import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { cancelTaskReminder, scheduleTaskReminder } from '@/lib/notifications';
import { useToastStore } from '@/stores/toastStore';
import { pendingTaskDeletions } from '@/lib/pendingTaskDeletions';
import { startTrashOperation } from '@/lib/trashOperation';
import { invalidateTasks, insertTask, patchTasks, selectTasks } from '@/hooks/taskCache';

function useRemoteUndoableDeleteTask() {
  const queryClient = useQueryClient();
  const showToast = useToastStore((s) => s.showToast);
  const deleteTask = useCallback(
    (taskId: string, options: { delayMs?: number; toast?: boolean } = {}): (() => void) => {
      // delayMs remains compatible with callers that display a longer Undo bar.
      // Persistence is immediate; Undo now restores the server's saved task.
      const rows = selectTasks(queryClient, () => true);
      const removedIds = new Set([taskId]);
      let added = true;
      while (added) {
        added = false;
        for (const row of rows) {
          if (row.parentTaskId && removedIds.has(row.parentTaskId) && !removedIds.has(row.id)) {
            removedIds.add(row.id); added = true;
          }
        }
      }
      for (const id of removedIds) {
        pendingTaskDeletions.add(id);
        void cancelTaskReminder(id).catch(() => Alert.alert('Task update', 'Couldn’t cancel a reminder on this device.'));
      }
      patchTasks(queryClient, (tasks) => tasks.filter((task) => !removedIds.has(task.id)));
      const clearPending = () => removedIds.forEach((id) => pendingTaskDeletions.delete(id));
      const refresh = async () => {
        await Promise.all([invalidateTasks(queryClient),
          queryClient.invalidateQueries({ queryKey: ['task-trash'] }),
          queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] })]);
      };
      const operation = startTrashOperation(async () => {
        try {
          await tasksApi.delete(taskId);
        } catch (error) {
          if (!String((error as Error).message).includes('404')) {
            for (const row of rows.filter((task) => removedIds.has(task.id))) {
              insertTask(queryClient, row);
              if (row.status !== 'completed' && row.reminderAt && new Date(row.reminderAt).getTime() > Date.now()) {
                void scheduleTaskReminder(row.id, row.title, new Date(row.reminderAt))
                  .catch(() => Alert.alert('Task update', 'Couldn’t restore a reminder on this device.'));
              }
            }
            throw error;
          }
        } finally {
          clearPending();
          await refresh();
        }
      }, async () => {
        const result = await tasksApi.restore(taskId);
        const restoredIds = new Set(result.tasks.map((task) => task.id));
        patchTasks(queryClient, (tasks) => tasks.filter((task) => !restoredIds.has(task.id)));
        for (const task of result.tasks) {
          insertTask(queryClient, task);
          if (task.status !== 'completed' && task.reminderAt && new Date(task.reminderAt).getTime() > Date.now()) {
            void scheduleTaskReminder(task.id, task.title, new Date(task.reminderAt))
              .catch(() => Alert.alert('Task update', 'Task restored. Its reminder couldn’t be scheduled on this device.'));
          }
        }
        await refresh();
      });
      void operation.removed.catch(() => Alert.alert('Task update', 'Couldn’t move task to Trash. Please try again.'));
      const undo = () => {
        void operation.undo().catch(() => Alert.alert('Task update', 'Couldn’t restore task. Try again from Settings → Trash.'));
      };
      if (options.toast !== false) showToast('Task moved to Trash', undo);
      return undo;
    }, [queryClient, showToast]);
  return { deleteTask };
}

export const useUndoableDeleteTask = taskSyncEnabled ? useLocalUndoableDeleteTask : useRemoteUndoableDeleteTask;
