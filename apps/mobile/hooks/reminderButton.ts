import { Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { QueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';
import { meApi } from '@/api/social';
import { tasksApi } from '@/api/tasks';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { captureTaskRuntime } from '@/lib/local-sync/task-runtime';
import { ensureReminderDelivery, reminderAccountIs, scheduleTaskReminder } from '@/lib/notifications';
import { createReminderActions, reminderTarget, type ReminderActionDeps } from '@/lib/reminderActions';
import { useToastStore } from '@/stores/toastStore';
import { invalidateTasks } from './taskCache';

const run = createReminderActions();

/** Apply a Complete or Snooze tap and say what actually happened. */
export async function handleReminderButton(
  response: Notifications.NotificationResponse,
  { userId, cache, openTask }: { userId: string; cache: QueryClient; openTask: () => void },
): Promise<void> {
  const { identifier, content } = response.notification.request;
  const target = reminderTarget(response.actionIdentifier, content.data);
  // Taken over here. A later launch must not replay the tap.
  await Notifications.clearLastNotificationResponseAsync().catch(() => {});
  if (!target) {
    Alert.alert('Nothing was changed', 'This reminder can’t be used from its notification. Open the task instead.',
      [{ text: 'Close', style: 'cancel' }, { text: 'Open task', onPress: openTask }]);
    return;
  }
  const deps: ReminderActionDeps = {
    current: () => reminderAccountIs(userId),
    ownedBy: async ({ owner, accountId }) => {
      if (owner) return owner === userId;
      // Saved tasks know their account without a connection.
      return (taskSyncEnabled ? captureTaskRuntime().userId : (await meApi.get()).id) === accountId;
    },
    local: taskSyncEnabled ? tasksApi : null,
    fetch: apiFetch,
    rescheduleLocal: async ({ owner }, task, until) => {
      if (!owner) return;
      const mode = await ensureReminderDelivery(false);
      if (mode === 'denied' || mode === 'unavailable') throw new Error('Reminders are not active on this phone.');
      await scheduleTaskReminder(task.id, task.title, until);
    },
  };
  const attempt = async (): Promise<void> => {
    const outcome = await run(target, deps);
    if (!outcome || !reminderAccountIs(userId)) return;
    // A failure can follow a write whose answer was lost, so refresh either way.
    void invalidateTasks(cache);
    if (outcome.ok) {
      // Android keeps a notification after one of its buttons is pressed.
      void Notifications.dismissNotificationAsync(identifier).catch(() => {});
      useToastStore.getState().showToast(outcome.message, openTask, { actionLabel: 'View', durationMs: 6000 });
      return;
    }
    Alert.alert(outcome.title, outcome.message, [
      { text: 'Close', style: 'cancel' },
      { text: 'Open task', onPress: openTask },
      ...(outcome.retry ? [{ text: 'Try again', onPress: () => void attempt() }] : []),
    ]);
  };
  await attempt();
}
