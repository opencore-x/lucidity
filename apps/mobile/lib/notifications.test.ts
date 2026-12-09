import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { TASK_REMINDER_CATEGORY } from '@lucidity/shared';
import { REMINDER_BUTTONS, reminderTarget } from './reminderActions';

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; }
function setup(saved?: { storage: Map<string, string>; scheduled: Map<string, any> }, platform = 'ios') {
  const storage = saved?.storage ?? new Map<string, string>();
  const scheduled = saved?.scheduled ?? new Map<string, any>();
  const channels: string[] = [];
  const requests: any[] = []; const alerts: unknown[] = []; const categories = new Map<string, any>();
  let permissions: () => Promise<{ granted: boolean }> = async () => ({ granted: true });
  let token: () => Promise<{ data: string }> = async () => ({ data: 'ExpoPushToken[synthetic]' });
  let request: () => Promise<Response> = async () => Response.json({ id: 'device-id', delivery: 'server' });
  let prompts = 0;
  let eligible = true;
  let savedTask: Record<string, unknown> = { id: 'task' };
  const reminderAt = new Date(Date.now() + 60000);
  const mocks: Record<string, unknown> = {
    'expo-notifications': { setNotificationHandler() {}, AndroidImportance: { HIGH: 4, DEFAULT: 3 }, SchedulableTriggerInputTypes: { DATE: 'date' },
      getPermissionsAsync: () => permissions(), requestPermissionsAsync: () => { prompts++; return permissions(); },
      getExpoPushTokenAsync: () => token(), setNotificationChannelAsync: async (id: string) => { channels.push(id); },
      setNotificationCategoryAsync: async (id: string, buttons: unknown) => { categories.set(id, buttons); },
      getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
      cancelScheduledNotificationAsync: async (id: string) => { scheduled.delete(id); },
      scheduleNotificationAsync: async (value: any) => { scheduled.set(value.identifier, value); },
    },
    'expo-secure-store': { getItemAsync: async (key: string) => storage.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => { storage.set(key, value); }, deleteItemAsync: async (key: string) => { storage.delete(key); } },
    'expo-constants': { default: { easConfig: { projectId: 'test-project' }, expoConfig: { ios: { bundleIdentifier: 'com.lucidity.app.dev' }, android: { package: 'com.lucidity.app.dev' } } } },
    './codingProgressNotification': { viewingCodingNotification: () => false },
    './reminderActions': { REMINDER_BUTTONS },
    '@lucidity/shared': { TASK_REMINDER_CATEGORY },
    'react-native': { AppState: { currentState: 'active' }, Platform: { OS: platform }, Alert: { alert: (...args: unknown[]) => alerts.push(args) } },
    uuidv7: { uuidv7: () => 'device-id' },
    '@/api/client': { getApiUrl: () => 'https://example.test', apiClient: async () => ({ tasks: eligible ? [{ ...savedTask, reminderAt }] : [] }),
      apiFetch: async (url: string, options: RequestInit) => { requests.push({ url, ...options }); return request(); } },
  };
  const output = ts.transpileModule(readFileSync(new URL('./notifications.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(output, { exports, require: (name: string) => {
    if (!(name in mocks)) throw new Error(`Unmocked dependency: ${name}`); return mocks[name];
  }, AbortController, setTimeout, clearTimeout, console });
  return { api: exports as typeof import('./notifications'), scheduled, requests, storage, alerts, reminderAt, channels, categories,
    setEligible: (value: boolean) => { eligible = value; },
    setTask: (value: Record<string, unknown>) => { savedTask = value; },
    setPermissions: (fn: typeof permissions) => { permissions = fn; }, setToken: (fn: typeof token) => { token = fn; },
    setRequest: (fn: typeof request) => { request = fn; }, prompts: () => prompts };
}

test('a delayed permission result from the previous account cannot register or schedule', async () => {
  const f = setup(); const gate = deferred<{ granted: boolean }>();
  f.setPermissions(() => gate.promise); f.api.setReminderAccount('alice');
  const pending = f.api.scheduleTaskReminder('old-task', 'Private title', new Date(Date.now() + 60000));
  f.api.setReminderAccount('bob'); gate.resolve({ granted: true }); await pending;
  assert.equal(f.requests.length, 0); assert.equal(f.scheduled.size, 0);
});
test('server registration removes legacy alerts and never also schedules a local copy', async () => {
  const f = setup(); f.api.setReminderAccount('alice');
  f.scheduled.set('old', { identifier: 'old', content: { data: { taskId: 'old' } } });
  await f.api.scheduleTaskReminder('task', 'Birthday', new Date(Date.now() + 60000));
  assert.equal(f.scheduled.size, 0); assert.equal(f.requests.length, 1);
  await f.api.scheduleTaskReminder('task-two', 'Another task', new Date(Date.now() + 60000));
  assert.equal(f.scheduled.size, 0); assert.equal(f.requests.length, 1);
  f.api.setReminderAccount(null); f.api.setReminderAccount('alice');
  f.setToken(async () => { throw new Error('offline'); });
  await f.api.scheduleTaskReminder('task', 'Birthday', new Date(Date.now() + 60000));
  assert.equal(f.scheduled.size, 0, 'a previously registered account must not duplicate server reminders after an offline restart');
});
test('permission checks on launch never prompt, and denied reminders create no alerts', async () => {
  const f = setup(); f.setPermissions(async () => ({ granted: false })); f.api.setReminderAccount('alice');
  await f.api.reconcileDeviceReminders(); assert.equal(f.prompts(), 0);
  await f.api.scheduleTaskReminder('task', 'Title', new Date(Date.now() + 60000));
  assert.equal(f.prompts(), 1); assert.equal(f.requests.length, 0); assert.equal(f.scheduled.size, 0);
});
test('local fallback reminders are cleared before sign-out and revocation uses a later revision', async () => {
  const f = setup(); f.api.setReminderAccount('alice');
  f.setRequest(async () => Response.json({ code: 'REMINDERS_NOT_ENABLED' }, { status: 503 }));
  await f.api.scheduleTaskReminder('task', 'Title', f.reminderAt);
  assert.equal(f.scheduled.size, 1);
  f.storage.set('lucidity-reminder-device', 'device-id');
  await f.api.disableReminderDelivery(); assert.equal(f.scheduled.size, 0);
  const revisions = f.requests.map((r) => JSON.parse(r.body).revision);
  assert.ok(revisions[1] > revisions[0]);
});
test('an uncertain registration never schedules a duplicate, including after an offline cold start', async () => {
  const f = setup(); f.api.setReminderAccount('alice');
  f.setRequest(async () => { throw new Error('response lost after registration'); });
  assert.equal(await f.api.ensureReminderDelivery(true), 'unavailable');
  await f.api.scheduleTaskReminder('task', 'Title', new Date(Date.now() + 60000));
  assert.equal(f.scheduled.size, 0);
  const restarted = setup(f); restarted.api.setReminderAccount('alice');
  restarted.setToken(async () => { throw new Error('offline'); });
  assert.equal(await restarted.api.ensureReminderDelivery(false), 'unavailable');
  await restarted.api.scheduleTaskReminder('task', 'Title', new Date(Date.now() + 60000));
  assert.equal(restarted.scheduled.size, 0);
});
test('an offline cold start retains local reminders for the same account', async () => {
  const f = setup(); f.api.setReminderAccount('alice');
  f.setRequest(async () => Response.json({ code: 'REMINDERS_NOT_ENABLED' }, { status: 503 }));
  await f.api.scheduleTaskReminder('task', 'Title', f.reminderAt);
  assert.equal(f.scheduled.size, 1);
  const restarted = setup(f); restarted.api.setReminderAccount('alice');
  restarted.setToken(async () => { throw new Error('offline'); });
  assert.equal(await restarted.api.ensureReminderDelivery(false), 'local');
  assert.equal(restarted.scheduled.size, 1);
  restarted.api.setReminderAccount('bob');
  await restarted.api.ensureReminderDelivery(false);
  assert.equal(restarted.scheduled.size, 0);
});
test('local fallback does not notify an editor who is not the task reminder recipient', async () => {
  const f = setup(); f.api.setReminderAccount('alice'); f.setEligible(false);
  f.setRequest(async () => Response.json({ code: 'REMINDERS_NOT_ENABLED' }, { status: 503 }));
  await f.api.scheduleTaskReminder('task', 'Assigned to someone else', f.reminderAt);
  assert.equal(f.scheduled.size, 0);
});
test('a late registration response cannot restore signed-out notification state', async () => {
  const f = setup(); const gate = deferred<Response>(); f.api.setReminderAccount('alice');
  f.setRequest(() => f.requests.length === 1 ? gate.promise : Promise.resolve(Response.json({ ok: true })));
  const pending = f.api.ensureReminderDelivery(true);
  while (!f.requests.length) await new Promise((resolve) => setTimeout(resolve, 0));
  await f.api.disableReminderDelivery();
  gate.resolve(Response.json({ id: 'device-id', delivery: 'server' }));
  assert.equal(await pending, 'denied');
  assert.equal(f.storage.has('lucidity-reminder-owner'), false);
  assert.equal(f.storage.has('lucidity-reminder-pending-owner'), false);
  assert.ok(JSON.parse(f.requests[1].body).revision > JSON.parse(f.requests[0].body).revision);
});


test('Android creates the reminder channel before a denied permission and keeps delivery inactive', async () => {
  const f = setup(undefined, 'android');
  f.api.setReminderAccount('alice');
  f.setPermissions(async () => ({ granted: false }));
  await f.api.reconcileSavedTaskReminder({ id: 'task', title: 'Birthday', recurringReminder: { daysBefore: 1, time: '22:00' } } as any);
  assert.deepEqual(f.channels, ['task-reminders']);
  assert.equal(f.prompts(), 1);
  assert.equal(f.requests.length, 0);
  assert.equal(f.scheduled.size, 0);
  assert.match(JSON.stringify(f.alerts), /Allow notifications in Settings/);
});

test('Android registers its package for permitted repeating reminders without a duplicate local alert', async () => {
  const f = setup(undefined, 'android');
  f.api.setReminderAccount('alice');
  await f.api.reconcileSavedTaskReminder({ id: 'task', title: 'Birthday', recurringReminder: { daysBefore: 1, time: '22:00' } } as any);
  assert.deepEqual(f.channels, ['task-reminders', 'coding-progress', 'task-mentions', 'automation-alerts']);
  assert.equal(JSON.parse(f.requests[0].body).appId, 'com.lucidity.app.dev');
  assert.equal(f.scheduled.size, 0);
  assert.equal(f.alerts.length, 0);
});

test('a local fallback reminder offers the buttons and names what it was scheduled for', async () => {
  const f = setup(); f.api.setReminderAccount('alice');
  f.setRequest(async () => Response.json({ code: 'REMINDERS_NOT_ENABLED' }, { status: 503 }));
  const taskId = '01900000-0000-7000-8000-000000000001';
  const occurrenceId = '01900000-0000-7000-8000-000000000002';
  f.setTask({ id: taskId, recurringFrequency: 'daily', currentOccurrenceId: occurrenceId });
  await f.api.scheduleTaskReminder(taskId, 'Title', f.reminderAt);
  assert.deepEqual(f.categories.get(TASK_REMINDER_CATEGORY), REMINDER_BUTTONS);
  const { content } = f.scheduled.get(taskId);
  assert.equal(content.categoryIdentifier, TASK_REMINDER_CATEGORY);
  const target = reminderTarget('complete', content.data);
  assert.equal(target?.occurrenceId, occurrenceId);
  assert.equal(target?.reminderAt, f.reminderAt.toISOString());
  assert.equal(target?.owner, 'alice');
});
