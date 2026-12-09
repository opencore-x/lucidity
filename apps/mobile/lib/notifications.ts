import { viewingCodingNotification } from './codingProgressNotification';
import { REMINDER_BUTTONS } from './reminderActions';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { Alert, AppState, Platform } from 'react-native';
import { uuidv7 } from 'uuidv7';
import { TASK_REMINDER_CATEGORY, type Task } from '@lucidity/shared';
import { apiClient, apiFetch, getApiUrl } from '@/api/client';

let account: string | null = null;
let generation = 0;
let serverReady = false;
let remotePending = false;
let notificationQueue: Promise<unknown> = Promise.resolve();
let revisionQueue: Promise<unknown> = Promise.resolve();
type DeliveryMode = 'server' | 'local' | 'denied' | 'unavailable';
let registering: { generation: number; promise: Promise<DeliveryMode> } | null = null;
const DEVICE_KEY = 'lucidity-reminder-device';
const OWNER_KEY = 'lucidity-reminder-owner';
const PENDING_OWNER_KEY = 'lucidity-reminder-pending-owner';
const LOCAL_OWNER_KEY = 'lucidity-reminder-local-owner';
const REVISION_KEY = 'lucidity-reminder-revision';

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = notificationQueue.then(operation);
  notificationQueue = result.catch(() => {});
  return result;
}
async function nextRevision(minimum = 0): Promise<number> {
  const result = revisionQueue.then(async () => {
    const value = Math.max(Number(await SecureStore.getItemAsync(REVISION_KEY) ?? 0) + 1, minimum);
    await SecureStore.setItemAsync(REVISION_KEY, String(value));
    return value;
  });
  revisionQueue = result.catch(() => {});
  return result;
}
async function cancelLocalTaskReminders() {
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  for (const request of requests) {
    if (typeof request.content.data?.taskId === 'string') await Notifications.cancelScheduledNotificationAsync(request.identifier);
  }
}
export function setReminderAccount(next: string | null): void {
  if (next === account) return;
  account = next; generation++; serverReady = false; remotePending = false;
  const scope = generation;
  const owner = next ? `${getApiUrl()}|${next}` : null;
  void serialize(async () => {
    if (scope !== generation) return;
    const previous = await SecureStore.getItemAsync(LOCAL_OWNER_KEY);
    if (scope !== generation) return;
    if (!owner || previous !== owner) await cancelLocalTaskReminders();
    if (owner) await SecureStore.setItemAsync(LOCAL_OWNER_KEY, owner);
    else await SecureStore.deleteItemAsync(LOCAL_OWNER_KEY);
  }).catch(() => {});
}
export const reminderAccountIs = (expected: string) => account === expected;

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const show = !!account && !(AppState.currentState === 'active' && viewingCodingNotification(notification.request.content.data));
    return { shouldShowAlert: show, shouldPlaySound: show, shouldSetBadge: false, shouldShowBanner: show, shouldShowList: show };
  },
});

export async function requestNotificationPermissions(): Promise<boolean> {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('task-reminders', {
    name: 'Task reminders', importance: Notifications.AndroidImportance.HIGH,
  });
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Register only after permission is granted. A stale account request cannot rebind this device. */
export async function ensureReminderDelivery(prompt: boolean, force = false): Promise<DeliveryMode> {
  if (!account) return 'denied';
  if (!force && serverReady) return 'server';
  if (registering?.generation === generation) return registering.promise;
  const scope = generation;
  const owner = `${getApiUrl()}|${account}`;
  const fallback = (): DeliveryMode => serverReady ? 'server' : remotePending ? 'unavailable' : 'local';
  const run = async (): Promise<DeliveryMode> => {
    const permitted = prompt ? await requestNotificationPermissions() : (await Notifications.getPermissionsAsync()).granted;
    if (scope !== generation) return 'denied';
    if (!permitted) { serverReady = false; return 'denied'; }
    // Buttons only. A failure here must not stop reminders from being delivered.
    await Notifications.setNotificationCategoryAsync(TASK_REMINDER_CATEGORY, REMINDER_BUTTONS).catch(() => {});
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('coding-progress', {
      name: 'Coding progress', importance: Notifications.AndroidImportance.DEFAULT,
    });
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('task-mentions', {
      name: 'Comment mentions', importance: Notifications.AndroidImportance.HIGH,
    });
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('automation-alerts', {
      name: 'Automation alerts', importance: Notifications.AndroidImportance.DEFAULT,
    });
    if (scope !== generation) return 'denied';
    if (await SecureStore.getItemAsync(OWNER_KEY) === owner && scope === generation) serverReady = true;
    if (await SecureStore.getItemAsync(PENDING_OWNER_KEY) === owner && scope === generation) remotePending = true;
    if (scope !== generation) return 'denied';
    const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
    const appId = Platform.OS === 'ios' ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package;
    if (!projectId || !appId) return fallback();
    try {
      const pushToken = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      let id = await SecureStore.getItemAsync(DEVICE_KEY) ?? uuidv7();
      let revision = await nextRevision();
      for (let attempt = 0; attempt < 2; attempt++) {
        if (scope !== generation) return 'denied';
        // Persist intent before the request: a lost response may still have registered the device.
        await serialize(async () => {
          if (scope !== generation) return;
          await SecureStore.setItemAsync(DEVICE_KEY, id);
          await SecureStore.setItemAsync(PENDING_OWNER_KEY, owner);
          if (scope !== generation) return;
          remotePending = true;
          await cancelLocalTaskReminders();
        });
        if (scope !== generation) return 'denied';
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const response = await apiFetch(`/api/reminder-devices/${id}`, { method: 'PUT',
          body: JSON.stringify({ pushToken, appId, revision }), signal: controller.signal,
        }).finally(() => clearTimeout(timeout));
        const body = await response.json() as { id?: string; code?: string; nextRevision?: number };
        if (scope !== generation) return 'denied';
        if (response.ok && body.id) {
          await serialize(async () => {
            if (scope !== generation) return;
            await SecureStore.setItemAsync(DEVICE_KEY, body.id!);
            await SecureStore.setItemAsync(OWNER_KEY, owner);
            await SecureStore.deleteItemAsync(PENDING_OWNER_KEY);
            if (scope !== generation) return;
            serverReady = true; remotePending = false;
            await cancelLocalTaskReminders();
          });
          if (scope !== generation) return 'denied';
          return 'server';
        }
        if (response.status === 409 && body.code === 'STALE_REGISTRATION' && Number.isSafeInteger(body.nextRevision)) {
          revision = await nextRevision(body.nextRevision);
        } else if (response.status === 409 && body.code === 'DEVICE_ID_IN_USE') {
          id = uuidv7(); revision = await nextRevision();
        } else if (response.status === 503 && body.code === 'REMINDERS_NOT_ENABLED') {
          await serialize(async () => {
            if (scope !== generation) return;
            await SecureStore.deleteItemAsync(OWNER_KEY);
            await SecureStore.deleteItemAsync(PENDING_OWNER_KEY);
            if (scope === generation) { serverReady = false; remotePending = false; }
          });
          return scope === generation ? 'local' : 'denied';
        } else return fallback();
      }
    } catch { /* A pending remote registration must not also schedule a local copy. */ }
    return scope === generation ? fallback() : 'denied';
  };
  const promise = run(); registering = { generation: scope, promise };
  try { return await promise; } finally { if (registering?.promise === promise) registering = null; }
}

export async function disableReminderDelivery(): Promise<void> {
  account = null; generation++; serverReady = false; remotePending = false;
  await serialize(async () => {
    await cancelLocalTaskReminders();
    await SecureStore.deleteItemAsync(OWNER_KEY);
    await SecureStore.deleteItemAsync(PENDING_OWNER_KEY);
    await SecureStore.deleteItemAsync(LOCAL_OWNER_KEY);
  }).catch(() => {});
  try {
    const id = await SecureStore.getItemAsync(DEVICE_KEY);
    if (!id) return;
    const revision = await nextRevision();
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 3000);
    await apiFetch(`/api/reminder-devices/${id}`, { method: 'DELETE', body: JSON.stringify({ revision }), signal: controller.signal })
      .finally(() => clearTimeout(timeout));
  } catch { /* Offline sign-out still clears local content; remote payloads contain no task title. */ }
}

type LocalReminder = Pick<Task, 'id' | 'title' | 'recurringFrequency' | 'currentOccurrenceId'>;
async function scheduleLocal(task: LocalReminder, reminderAt: Date, scope: number) {
  if (scope !== generation || !account || serverReady || remotePending || reminderAt.getTime() <= Date.now()) return;
  await Notifications.scheduleNotificationAsync({ identifier: task.id,
    content: { title: 'Reminder', body: task.title, categoryIdentifier: TASK_REMINDER_CATEGORY,
      data: { taskId: task.id, occurrenceId: task.recurringFrequency ? task.currentOccurrenceId : null,
        reminderAt: reminderAt.toISOString(), owner: account } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminderAt, channelId: 'task-reminders' },
  });
  if (scope !== generation || serverReady || remotePending) await Notifications.cancelScheduledNotificationAsync(task.id);
}
export async function scheduleTaskReminder(taskId: string, title: string, reminderAt: Date): Promise<void> {
  const scope = generation;
  const mode = await ensureReminderDelivery(true);
  const eligible = mode === 'local' ? await localReminderTask(taskId, reminderAt) : undefined;
  await serialize(async () => {
    if (scope !== generation) return;
    await Notifications.cancelScheduledNotificationAsync(taskId);
    if (eligible) await scheduleLocal({ ...eligible, title }, new Date(reminderAt), scope);
  });
}
/** The server's copy, only when this account is the one to remind at that time. */
async function localReminderTask(taskId: string, reminderAt: Date): Promise<Task | undefined> {
  const result = await apiClient<{ tasks: Task[] }>('/api/tasks/reminders');
  return result.tasks.find((task) => task.id === taskId && task.reminderAt
    && new Date(task.reminderAt).getTime() === new Date(reminderAt).getTime());
}
export async function cancelTaskReminder(taskId: string): Promise<void> {
  await serialize(() => Notifications.cancelScheduledNotificationAsync(taskId));
}
export async function reconcileSavedTaskReminder(task: Task, prompt = true): Promise<void> {
  const scope = generation;
  try {
    await cancelTaskReminder(task.id);
    if (scope !== generation) return;
    if (!task.reminderAt && !task.recurringReminder) return;
    const mode = await ensureReminderDelivery(prompt);
    if (scope !== generation) return;
    if ((task.recurringReminder && mode !== 'server' || mode === 'denied' || mode === 'unavailable') && prompt) {
      Alert.alert(task.recurringReminder ? 'Repeating reminder saved' : 'Reminder saved', mode === 'denied'
        ? 'Allow notifications in Settings to receive reminders.'
        : 'This device could not connect to server reminders. Future alerts are not active here yet. Open the app to retry.');
    }
    if (mode === 'local' && task.status !== 'completed' && task.reminderAt) {
      const eligible = await localReminderTask(task.id, task.reminderAt);
      if (eligible) {
        await serialize(() => scheduleLocal({ ...eligible, title: task.title }, new Date(task.reminderAt!), scope));
      }
    }
  } catch { Alert.alert('Task saved', 'The reminder could not be scheduled on this device.'); }
}
export async function reconcileDeviceReminders(): Promise<void> {
  const scope = generation;
  const mode = await ensureReminderDelivery(false, true);
  if (scope !== generation) return;
  if (mode !== 'local') { await serialize(cancelLocalTaskReminders); return; }
  const result = await apiClient<{ tasks: Task[] }>('/api/tasks/reminders');
  await serialize(async () => {
    if (scope !== generation || serverReady || remotePending) return;
    await cancelLocalTaskReminders();
    for (const task of result.tasks) if (task.reminderAt) await scheduleLocal(task, new Date(task.reminderAt), scope);
  });
}
