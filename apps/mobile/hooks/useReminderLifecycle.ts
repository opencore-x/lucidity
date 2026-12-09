import { meApi } from '@/api/social';
import { codingNotificationTarget } from '@/lib/codingProgressNotification';
import { useRouter, type Href } from 'expo-router';
import { followupsApi } from '@/api/followups';
import * as React from 'react';
import { AppState, Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useAuth } from '@clerk/clerk-expo';
import { useQueryClient } from '@tanstack/react-query';
import { setReminderAccount, reconcileDeviceReminders, reminderAccountIs } from '@/lib/notifications';
import { isReminderButton } from '@/lib/reminderActions';
import { tasksApi } from '@/api/tasks';
import { useSheetStore } from '@/stores/sheetStore';
import { taskKey } from './taskCache';
import { handleReminderButton } from './reminderButton';

const handled = new Set<string>();
export function useReminderLifecycle() {
  const { userId } = useAuth();
  const cache = useQueryClient();
  const router = useRouter();
  React.useEffect(() => {
    setReminderAccount(userId ?? null);
    if (!userId) return;
    let alive = true;
    const refresh = () => { void reconcileDeviceReminders().catch(() => {}); };
    const openTask = async (data: Record<string, unknown>, key?: string) => {
      if (typeof data.taskId !== 'string') return;
      const target = data.taskId;
      try {
        const [task, occurrence] = await Promise.all([
          tasksApi.get(target),
          typeof data.occurrenceId === 'string' ? tasksApi.occurrence(target, data.occurrenceId) : Promise.resolve(undefined),
        ]);
        // A tap on the notification itself carries a key. A later "Open task" button does not.
        if ((key && !alive) || !reminderAccountIs(userId)) return;
        if (key) handled.add(key);
        cache.setQueryData(taskKey(task.id), task);
        useSheetStore.getState().openSheet(task, occurrence, typeof data.commentId === 'string' ? data.commentId : undefined);
        if (key) await Notifications.clearLastNotificationResponseAsync();
      } catch {
        if ((!key || alive) && reminderAccountIs(userId)) Alert.alert('Task unavailable', 'Connect to the account that can access this task. It may also have been deleted.');
      }
    };
    const open = async (response: Notifications.NotificationResponse | null) => {
      if (!response || !alive) return;
      const key = response.notification.request.identifier;
      const data = response.notification.request.content.data ?? {};
      if (isReminderButton(response.actionIdentifier)) {
        await handleReminderButton(response, { userId, cache, openTask: () => void openTask(data) });
        return;
      }
      if (handled.has(key)) return;
      if (data.kind === 'webhook-automation') {
        try {
          const account = await meApi.get();
          if (!alive || !reminderAccountIs(userId) || handled.has(key)) return;
          handled.add(key);
          if (data.accountId === account.id) router.push('/notifications');
          await Notifications.clearLastNotificationResponseAsync();
        } catch { /* Keep the response available if the account could not be checked. */ }
        return;
      }
      if (data.kind === 'coding-progress') {
        try {
          const account = await meApi.get();
          const target = codingNotificationTarget(data, account.id);
          if (!target) throw new Error('Wrong account or invalid conversation');
          if (!alive || !reminderAccountIs(userId) || handled.has(key)) return;
          handled.add(key);
          router.push({ pathname: '/(tabs)/(code)', params: { repo: target.repoId,
            worker: target.workerId, computer: target.computerId } } as Href);
          await Notifications.clearLastNotificationResponseAsync();
        } catch {
          if (alive && reminderAccountIs(userId)) Alert.alert('Conversation unavailable', 'Connect to the account that owns this coding session and try again.');
        }
        return;
      }
      if (typeof data.followupId === 'string') {
        try {
          const { followup } = await followupsApi.get(data.followupId);
          if (followup.invokerId !== data.accountId) throw new Error('Wrong account');
          const source = followup.source;
          const task = source?.kind === 'comment' ? await tasksApi.get(source.taskId) : null;
          if (!alive || !reminderAccountIs(userId) || handled.has(key)) return;
          handled.add(key);
          if (source?.kind === 'comment' && task && followup.kind !== 'draft') {
            cache.setQueryData(taskKey(task.id), task);
            useSheetStore.getState().openSheet(task, undefined, source.commentId);
          } else if (source?.kind === 'message' && followup.kind !== 'draft') {
            router.push({ pathname: '/chat/[id]', params: { id: source.conversationId, messageId: source.messageId } } as Href);
          } else router.push({ pathname: '/followups/[id]', params: { id: followup.id } } as Href);
          await Notifications.clearLastNotificationResponseAsync();
        } catch {
          if (alive && reminderAccountIs(userId)) Alert.alert('Reminder unavailable', 'Connect to the account that created this reminder. Its source may no longer be available.');
        }
        return;
      }
      await openTask(data, key);
    };
    refresh();
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    const taps = Notifications.addNotificationResponseReceivedListener((response) => { void open(response); });
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    return () => { alive = false; app.remove(); taps.remove(); setReminderAccount(null); };
  }, [userId, cache, router]);
}
