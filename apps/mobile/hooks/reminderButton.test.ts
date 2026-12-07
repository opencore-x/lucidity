import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as reminderActions from '../lib/reminderActions';

const data = { taskId: '01900000-0000-7000-8000-000000000001', occurrenceId: null,
  reminderAt: '2026-12-07T09:00:00.000Z', accountId: '01900000-0000-7000-8000-0000000000a1' };

type Button = { text: string; onPress?: () => void };

function setup() {
  const toasts: string[] = []; const dismissed: string[] = []; const alerts: { title: string; buttons: Button[] }[] = [];
  let online = false; let cleared = 0;
  const mocks: Record<string, unknown> = {
    'react-native': { Alert: { alert: (title: string, _message: string, buttons: Button[]) => alerts.push({ title, buttons }) } },
    'expo-notifications': { clearLastNotificationResponseAsync: async () => { cleared++; },
      dismissNotificationAsync: async (id: string) => { dismissed.push(id); } },
    '@/api/client': { apiFetch: async (_path: string, init: RequestInit) => {
      if (!online) throw new TypeError('Network request failed');
      return Response.json({ operationId: (init.headers as Record<string, string>)['X-Lucidity-Operation-Id'], accepted: true });
    } },
    '@/api/social': { meApi: { get: async () => ({ id: data.accountId }) } },
    '@/api/tasks': { tasksApi: {} },
    '@/lib/local-sync/task-config': { taskSyncEnabled: false },
    '@/lib/local-sync/task-runtime': { captureTaskRuntime: () => { throw new Error('not used'); } },
    '@/lib/notifications': { reminderAccountIs: () => true, ensureReminderDelivery: async () => 'server', scheduleTaskReminder: async () => {} },
    '@/lib/reminderActions': reminderActions,
    '@/stores/toastStore': { useToastStore: { getState: () => ({ showToast: (message: string) => toasts.push(message) }) } },
    './taskCache': { invalidateTasks: async () => {} },
  };
  const output = ts.transpileModule(readFileSync(new URL('./reminderButton.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(output, { exports, require: (name: string) => {
    if (!(name in mocks)) throw new Error(`Unmocked dependency: ${name}`); return mocks[name];
  }, console });
  const { handleReminderButton } = exports as typeof import('./reminderButton');
  const tap = (content: unknown = data) => handleReminderButton({ actionIdentifier: 'complete',
    notification: { date: 0, request: { identifier: 'shown', content: { data: content } } } } as any,
    { userId: 'user_1', cache: {} as any, openTask: () => {} });
  return { tap, toasts, dismissed, alerts, cleared: () => cleared, reconnect: () => { online = true; } };
}

test('an offline tap shows a failure, keeps the notification, and Try again finishes it', async () => {
  const f = setup();
  await f.tap();
  assert.deepEqual([f.toasts.length, f.dismissed.length, f.alerts.length], [0, 0, 1]);
  assert.equal(f.alerts[0]!.title, 'Couldn’t confirm');
  f.reconnect();
  f.alerts[0]!.buttons.find((button) => button.text === 'Try again')!.onPress!();
  while (!f.toasts.length) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([f.toasts, f.dismissed], [['Completed'], ['shown']]);
});

test('a notification without the details to act on changes nothing and offers the task', async () => {
  const f = setup(); f.reconnect();
  await f.tap({ taskId: data.taskId });
  assert.equal(f.alerts[0]!.title, 'Nothing was changed');
  assert.deepEqual([f.toasts.length, f.dismissed.length, f.cleared()], [0, 0, 1]);
});
