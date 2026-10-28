import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import type {
  WorkspaceModelPreferences,
  WorkspaceCommand,
  WorkspaceSnapshot,
} from '@lucidity/shared';
import {
  loadWorkspaceModels,
  saveWorkspaceModels,
  workspaceModelKey,
} from './workspaceModelSettings';
import { composerModelPreferences } from './agentModels';

const a = { repoId: 'repo', workerId: 'worktree-a' };
const b = { repoId: 'repo', workerId: 'worktree-b' };
const chosen: WorkspaceModelPreferences = {
  provider: 'codex',
  model: 'chosen',
  effort: 'high',
};
const defaults = {
  codeProvider: 'codex' as const,
  codeModel: 'original',
  codeEffort: 'medium' as const,
  chatProvider: 'claude' as const,
  chatModel: 'default',
  chatEffort: 'auto' as const,
};

test('confirmed model changes update only their account, computer, repository, worktree and provider', async () => {
  const cache = new QueryClient();
  const key = workspaceModelKey('account', 'computer', a, 'codex');
  const otherKeys = [
    workspaceModelKey('account', 'computer', b, 'codex'),
    workspaceModelKey(
      'account',
      'computer',
      { repoId: 'repo', mode: 'in-place' },
      'codex',
    ),
    workspaceModelKey('other-account', 'computer', a, 'codex'),
    workspaceModelKey('account', 'other-computer', a, 'codex'),
    workspaceModelKey(
      'account',
      'computer',
      { ...a, repoId: 'other-repo' },
      'codex',
    ),
    workspaceModelKey('account', 'computer', a, 'claude'),
  ];
  for (const k of [key, ...otherKeys]) cache.setQueryData(k, null);
  let confirm!: (snapshot: WorkspaceSnapshot) => void;
  let sent: WorkspaceCommand | undefined;
  const client = {
    workspaces: (command: WorkspaceCommand) => {
      sent = command;
      return new Promise<WorkspaceSnapshot>((resolve) => {
        confirm = resolve;
      });
    },
  };
  const save = saveWorkspaceModels(cache, key, client, a, chosen);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(cache.getQueryData(key), null, 'wait for confirmation');
  let staleRead!: (value: null) => void;
  const readDuringSave = cache
    .fetchQuery({
      queryKey: key,
      queryFn: () =>
        new Promise<null>((resolve) => {
          staleRead = resolve;
        }),
    })
    .catch(() => {});
  confirm({ workers: [], modelPreferences: chosen });
  await save;
  staleRead(null);
  await readDuringSave;
  assert.deepEqual(sent, {
    action: 'save-model-settings',
    repoId: 'repo',
    workerId: a.workerId,
    checkout: false,
    provider: 'codex',
    modelPreferences: chosen,
  });
  assert.deepEqual(cache.getQueryData(key), chosen);
  for (const k of otherKeys) assert.equal(cache.getQueryData(k), null);
  assert.deepEqual(
    composerModelPreferences(
      defaults,
      'code',
      'codex',
      undefined,
      cache.getQueryData(key),
    ),
    chosen,
  );
  assert.equal(
    composerModelPreferences(
      defaults,
      'code',
      'codex',
      undefined,
      cache.getQueryData(otherKeys[0]!),
    ).effort,
    'medium',
  );
  assert.equal(defaults.codeModel, 'original');
  cache.clear();
});

test('old reads and failed writes cannot replace a confirmed conversation choice', async () => {
  const cache = new QueryClient();
  const key = workspaceModelKey('account', 'computer', a, 'codex');
  cache.setQueryData(key, chosen);
  let resolveRead!: (value: null) => void;
  const oldRead = cache
    .fetchQuery({
      queryKey: key,
      queryFn: () =>
        new Promise<null>((resolve) => {
          resolveRead = resolve;
        }),
    })
    .catch(() => {});
  const next = { ...chosen, effort: 'xhigh' as const };
  await saveWorkspaceModels(
    cache,
    key,
    { workspaces: async () => ({ workers: [], modelPreferences: next }) },
    a,
    next,
  );
  resolveRead(null);
  await oldRead;
  assert.deepEqual(cache.getQueryData(key), next);
  await assert.rejects(
    saveWorkspaceModels(
      cache,
      key,
      {
        workspaces: async () => {
          throw new Error('offline');
        },
      },
      a,
      chosen,
    ),
    /offline/,
  );
  assert.deepEqual(cache.getQueryData(key), next);
  await assert.rejects(
    loadWorkspaceModels(
      { workspaces: async () => ({ workers: [] }) },
      a,
      'codex',
    ),
    /Update Lucidity/,
  );
  cache.clear();
});

test('worktree choices override global defaults for retained providers, including automatic choices', () => {
  const resume =
    'lucidity-session:' +
    Buffer.from(
      JSON.stringify({
        provider: 'claude',
        id: 'old-thread',
        model: 'retained',
        effort: 'low',
      }),
    ).toString('base64url');
  assert.deepEqual(
    composerModelPreferences(defaults, 'code', 'claude', resume, {
      provider: 'claude',
      model: 'local',
      effort: 'max',
    }),
    { provider: 'claude', model: 'local', effort: 'max' },
  );
  assert.deepEqual(
    composerModelPreferences(defaults, 'code', 'claude', resume, {
      provider: 'claude',
      model: 'default',
      effort: 'auto',
    }),
    { provider: 'claude', model: 'retained', effort: 'low' },
  );
});
