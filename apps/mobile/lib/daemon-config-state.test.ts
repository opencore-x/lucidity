import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from 'zustand/vanilla';
import type { DaemonConfigView, DaemonConfigPatch } from '@lucidity/shared';
import { daemonConfigState } from './daemon-config-state';

const config: DaemonConfigView = {
  chatProvider: 'claude',
  chatModel: 'default',
  chatEffort: 'auto',
  codeProvider: 'codex',
  codeModel: 'model-a',
  codeEffort: 'medium',
  reflect: true,
  allowInPlace: true,
  briefingTime: '08:00',
  weeklyReview: false,
  weeklyReviewDay: 0,
  weeklyReviewTime: '18:00',
  delivery: 'macos',
  machineName: 'Test Mac',
  timezone: null,
  capabilities: { tasks: false, memory: false, connected: false },
  agentMode: 'off',
  apiUrl: 'https://example.invalid',
  chatPort: 4849,
  shellCwd: '/tmp',
  vaultPath: '/tmp',
  notesPath: null,
  workspaceRoot: null,
  repos: [],
  repoRoots: [],
  hasOauthToken: false,
};
function fixture() {
  const reads: ((config: DaemonConfigView) => void)[] = [];
  const writes: {
    patch: DaemonConfigPatch;
    success: (value: DaemonConfigView) => void;
    fail: (message: string) => void;
  }[] = [];
  const errors: string[] = [];
  const disk = new Map<string, string>();
  const store = createStore(
    daemonConfigState({
      client: () => ({
        getConfig: (done) => {
          if (done) reads.push((value) => done(value, { needsRestart: false, restarting: false }));
        },
        setConfig: (patch, restart, done, error) => {
          assert.equal(restart, false);
          writes.push({
            patch,
            success: (value) => done!(value, { needsRestart: false, restarting: false }),
            fail: error!,
          });
        },
      }),
      load: async (account) => disk.get(account) ?? '{}',
      save: async (account, value) => {
        disk.set(account, value);
      },
      notify: (message) => errors.push(message),
    })
  );
  store.setState({ account: 'test', config, hydrated: true });
  return { store, reads, writes, errors, disk };
}

test('High and XHigh are confirmed and cached independently for chat and coding', async () => {
  const f = fixture();
  for (const role of ['code', 'chat'] as const)
    for (const effort of ['high', 'xhigh'] as const) {
      const before = f.store.getState().config!;
      f.store.getState().setEffort(role, effort);
      assert.equal(f.store.getState().saving, true);
      assert.equal(f.store.getState().config, before);
      const write = f.writes.at(-1)!;
      assert.deepEqual(write.patch, { [`${role}Effort`]: effort });
      write.success({ ...before, ...write.patch });
      assert.equal(f.store.getState().saving, false);
      assert.equal(f.store.getState().config![`${role}Effort`], effort);
    }
  await new Promise((resolve) => setTimeout(resolve, 0));
  await f.store.getState().activate('test');
  assert.equal(f.store.getState().config?.codeEffort, 'xhigh');
  assert.equal(f.store.getState().config?.chatEffort, 'xhigh');
});

test('old reads cannot replace a saved effort and writes cannot overtake each other', () => {
  const f = fixture();
  f.store.getState().hydrate();
  f.store.getState().setEffort('code', 'high');
  f.store.getState().setModel('code', 'other');
  assert.equal(f.writes.length, 1);
  f.writes[0]!.success({ ...config, codeEffort: 'high' });
  f.reads[0]!(config);
  assert.equal(f.store.getState().config?.codeEffort, 'high');
  f.store
    .getState()
    .setModel('code', 'other', { id: 'other', label: 'Other', efforts: ['high', 'xhigh'] });
  assert.deepEqual(f.writes[1]!.patch, { codeModel: 'other', codeEffort: 'high' });
});

test('failed saves retain confirmed settings and allow retry', () => {
  const f = fixture();
  f.store.getState().setEffort('code', 'xhigh');
  f.writes[0]!.fail('Computer offline');
  assert.equal(f.store.getState().config?.codeEffort, 'medium');
  assert.equal(f.store.getState().saving, false);
  assert.deepEqual(f.errors, ['Computer offline']);
  f.store.getState().setEffort('code', 'xhigh');
  assert.equal(f.writes.length, 2);
});

test('account changes invalidate writes, and provider changes reset model and effort together', async () => {
  const f = fixture();
  f.store.getState().setProvider('chat', 'codex');
  assert.deepEqual(f.writes[0]!.patch, {
    chatProvider: 'codex',
    chatModel: 'default',
    chatEffort: 'auto',
  });
  await f.store.getState().activate('other');
  f.writes[0]!.success({ ...config, chatProvider: 'codex' });
  assert.equal(f.store.getState().config, null);
  assert.equal(f.store.getState().saving, false);
});

test('the background fallback setting saves on its own and skips an unchanged value', () => {
  const { store, writes } = fixture();
  store.getState().setBackgroundFallback(true);
  assert.deepEqual(writes[0]!.patch, { backgroundFallback: true });
  writes[0]!.success({ ...config, backgroundFallback: true });
  store.getState().setBackgroundFallback(true);
  assert.equal(writes.length, 1);
});
