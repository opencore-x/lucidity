import * as React from 'react';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { AccountSessionProvider } from './AccountSessionProvider';
import { sessionFetch } from './requestSession';
import { useSheetStore } from '../../stores/sheetStore';
import { useRequestSheetStore } from '../../stores/requestSheetStore';
import { useTeamsStore } from '../../stores/teamsStore';
import { useToastStore } from '../../stores/toastStore';
import type { Task } from '@lucidity/shared';

// Keep the real account reset and Zustand stores; only native keychain I/O is
// replaced in this Node test. Handle onboarding added this native dependency.
const require = createRequire(import.meta.url);
const secureStorePath = require.resolve('expo-secure-store');
const saved = new Map<string, string>();
require.cache[secureStorePath] = {
  id: secureStorePath, filename: secureStorePath, loaded: true,
  exports: {
    getItemAsync: async (key: string) => saved.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { saved.set(key, value); },
    deleteItemAsync: async (key: string) => { saved.delete(key); },
  },
} as NodeModule;
const { resetAccountUi }: typeof import('./resetAccountUi') = require('./resetAccountUi');
const { useHandlePromptStore }: typeof import('../../stores/handlePromptStore') = require('../../stores/handlePromptStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('switching accounts remounts consumers with no previous identity, organizations, tasks, or mutations', async (t) => {
  const clients: QueryClient[] = [];
  const rendered: unknown[] = [];
  const requests: Promise<Response>[] = [];
  const sheetTasks: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: RequestInit) =>
    Response.json({ authorization: new Headers(options?.headers).get('Authorization') })
  );
  function Screen() {
    const client = useQueryClient();
    clients.push(client);
    rendered.push(client.getQueryData(['organizations']));
    sheetTasks.push(useSheetStore.getState().currentTask());
    React.useEffect(() => {
      requests.push(sessionFetch('https://example.test/api/organizations'));
    }, []);
    return null;
  }
  const tokens = { alice: async () => 'alice-token', bob: async () => 'bob-token' };
  const tree = (account: keyof typeof tokens) => (
    <AccountSessionProvider sessionKey={account} getToken={tokens[account]} resetUi={resetAccountUi}>
      <Screen />
    </AccountSessionProvider>
  );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(tree('alice'));
  });
  t.after(async () => {
    await act(async () => root.unmount());
  });
  const alice = clients.at(-1)!;
  for (const key of ['me', 'organizations', 'projects', 'tasks', 'apiKey', 'journal']) {
    alice.setQueryData([key], { private: 'alice-only' });
  }
  alice.getMutationCache().build(alice, { mutationKey: ['organizations'] });
  useSheetStore.getState().openSheet({ id: 'private-task', title: 'Private task' } as Task);
  useRequestSheetStore.getState().openNew('private-org', { title: 'Private request' });
  useTeamsStore.getState().selectOrganization('private-org');
  useHandlePromptStore.getState().activate('alice');
  useHandlePromptStore.getState().open();
  let undos = 0;
  useToastStore.getState().showToast('Undo Alice completion', () => { undos++; });
  await act(async () => {
    root.update(tree('bob'));
  });
  const bob = clients.at(-1)!;
  assert.notEqual(alice, bob);
  assert.deepEqual(rendered, [undefined, undefined]);
  assert.deepEqual(sheetTasks, [null, null]);
  assert.equal(useRequestSheetStore.getState().draft, null);
  assert.equal(useTeamsStore.getState().organizationId, null);
  assert.equal(useHandlePromptStore.getState().accountId, null);
  assert.equal(useHandlePromptStore.getState().isPresented, false);
  assert.equal(useToastStore.getState().visible, false);
  assert.equal(useToastStore.getState().onUndo, null);
  useToastStore.getState().handleUndo();
  assert.equal(undos, 0);
  assert.equal(bob.getQueryCache().getAll().length, 0);
  assert.equal(bob.getMutationCache().getAll().length, 0);
  assert.equal(alice.getQueryCache().getAll().length, 0);
  assert.equal(alice.getMutationCache().getAll().length, 0);
  assert.deepEqual(await Promise.all(requests.map(async (r) => (await r).json())), [
    { authorization: 'Bearer alice-token' },
    { authorization: 'Bearer bob-token' },
  ]);
  // A late mutation callback still holds the old client, never Bob's.
  alice.setQueryData(['organizations'], [{ viewerRole: 'owner' }]);
  assert.equal(bob.getQueryData(['organizations']), undefined);
  alice.clear();
});

test('a new getToken for the same account keeps requests in flight and uses the new getter', async (t) => {
  let release!: (value: Response) => void;
  const calls: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: RequestInit) => {
    calls.push(new Headers(options?.headers).get('Authorization'));
    if (calls.length === 1) return new Promise<Response>((resolve) => (release = resolve));
    return Response.json({ ok: true });
  });
  const tree = (getToken: () => Promise<string>) => (
    <AccountSessionProvider sessionKey="alice" getToken={getToken}>{null}</AccountSessionProvider>
  );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(tree(async () => 'first-token'));
  });
  t.after(async () => {
    await act(async () => root.unmount());
  });
  const slow = sessionFetch('https://example.test/api/commands');
  await new Promise((r) => setTimeout(r, 0));
  await act(async () => {
    root.update(tree(async () => 'refreshed-token'));
  });
  release(Response.json({ answered: true }));
  assert.deepEqual(await (await slow).json(), { answered: true });
  await sessionFetch('https://example.test/api/tasks');
  assert.deepEqual(calls, ['Bearer first-token', 'Bearer refreshed-token']);
});
