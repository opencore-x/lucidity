import * as React from 'react';
import { AppState, Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useAuth } from '@clerk/clerk-expo';
import { useQueryClient } from '@tanstack/react-query';
import { setReminderAccount, reconcileDeviceReminders, reminderAccountIs } from '@/lib/notifications';
import { tasksApi } from '@/api/tasks';
import { useSheetStore } from '@/stores/sheetStore';
import { taskKey } from './taskCache';

const handled = new Set<string>();
export function useReminderLifecycle() {
  const { userId } = useAuth();
  const cache = useQueryClient();
  React.useEffect(() => {
    setReminderAccount(userId ?? null);
    if (!userId) return;
    let alive = true;
    const refresh = () => { void reconcileDeviceReminders().catch(() => {}); };
    const open = async (response: Notifications.NotificationResponse | null) => {
      if (!response || !alive) return;
      const key = response.notification.request.identifier;
      const data = response.notification.request.content.data ?? {};
      if (handled.has(key) || typeof data.taskId !== 'string') return;
      const target = data.taskId;
      try {
        const [task, occurrence] = await Promise.all([
          tasksApi.get(target),
          typeof data.occurrenceId === 'string' ? tasksApi.occurrence(target, data.occurrenceId) : Promise.resolve(undefined),
        ]);
        if (!alive || !reminderAccountIs(userId)) return;
        handled.add(key);
        cache.setQueryData(taskKey(task.id), task);
        useSheetStore.getState().openSheet(task, occurrence, typeof data.commentId === 'string' ? data.commentId : undefined);
        await Notifications.clearLastNotificationResponseAsync();
      } catch {
        if (alive && reminderAccountIs(userId)) Alert.alert('Task unavailable', 'Connect to the account that can access this task. It may also have been deleted.');
      }
    };
    refresh();
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    const taps = Notifications.addNotificationResponseReceivedListener((response) => { void open(response); });
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    return () => { alive = false; app.remove(); taps.remove(); setReminderAccount(null); };
  }, [userId, cache]);
}
