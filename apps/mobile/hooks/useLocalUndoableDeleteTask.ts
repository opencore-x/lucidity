import { useCallback } from 'react';
import { Alert } from 'react-native';
import { captureTaskRuntime } from '@/lib/local-sync/task-runtime';
import {
  trashLocalTask,
  restoreLocalDeletion,
} from '@/lib/local-sync/task-client';
import { cancelTaskReminder } from '@/lib/notifications';
import { useToastStore } from '@/stores/toastStore';
import { savedReminder } from './useLocalTasks';

export function useLocalUndoableDeleteTask() {
  const deleteTask = useCallback(
    (id: string, options: { delayMs?: number; toast?: boolean } = {}) => {
      const runtime = captureTaskRuntime();
      const removed = trashLocalTask(id);
      const undo = () => {
        void removed
          .then(async ({ operationId }) => {
            runtime.assertActive();
            const restored = await restoreLocalDeletion(id, operationId);
            restored.tasks.forEach((task) => savedReminder(task));
          })
          .catch((error: Error) =>
            Alert.alert('Couldn’t restore task', error.message),
          );
      };
      void removed
        .then(() => {
          runtime.assertActive();
          void cancelTaskReminder(id).catch(() => {});
          if (options.toast !== false)
            useToastStore.getState().showToast('Task moved to Trash', undo);
        })
        .catch((error: Error) =>
          Alert.alert('Couldn’t move task to Trash', error.message),
        );
      return undo;
    },
    [],
  );
  return { deleteTask };
}
