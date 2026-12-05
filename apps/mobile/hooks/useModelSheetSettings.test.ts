import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as models from '../lib/agentModels';
import { roleModel, roleEffort } from '../lib/daemon-config-state';
import type { ModelSheetTarget } from '../stores/modelSheetStore';
import type { WorkspaceModelPreferences } from '@lucidity/shared';

function fixture() {
  const config = {
    codeProvider: 'codex',
    codeModel: 'default',
    codeEffort: 'medium',
    chatProvider: 'claude',
    chatModel: 'default',
    chatEffort: 'auto',
  };
  let target: ModelSheetTarget | undefined = {
    context: { repoId: 'repo', workerId: 'a' },
    provider: 'codex',
  };
  const saved = new Map<string, WorkspaceModelPreferences>();
  const globalWrites: unknown[][] = [];
  const discoveries: unknown[][] = [];
  const global = {
    config,
    saving: false,
    setModel: (...args: unknown[]) => globalWrites.push(args),
    setEffort: (...args: unknown[]) => globalWrites.push(args),
    setProvider: (...args: unknown[]) => globalWrites.push(args),
  };
  const exports: any = {};
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL('./useModelSheetSettings.ts', import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText,
    {
      exports,
      require: (name: string) => {
        if (name === '@/lib/agentModels') return models;
        if (name === '@/stores/modelSheetStore')
          return {
            useModelSheetStore: () => ({
              role: 'code',
              target,
              isPresented: true,
            }),
          };
        if (name === '@/stores/daemonConfigStore')
          return { useDaemonConfigStore: () => global, roleModel, roleEffort };
        if (name === '@/stores/computerStore')
          return { useComputerAvailability: () => ({ canSend: true }) };
        if (name === './useAgentModels')
          return { useAgentModels: (...args: unknown[]) => { discoveries.push(args); return {}; } };
        assert.equal(name, './useWorkspaceModelSettings');
        return {
          useWorkspaceModelSettings: (
            context: ModelSheetTarget['context'] | undefined,
          ) => {
            const key = context?.workerId ?? 'main';
            return {
              preferences: saved.get(key),
              ready: true,
              availability: { canSend: true },
              save: (value: WorkspaceModelPreferences) => saved.set(key, value),
            };
          },
        };
      },
    },
  );
  return {
    read: () => exports.useModelSheetSettings(),
    saved,
    globalWrites,
    discoveries,
    target: (value?: ModelSheetTarget) => {
      target = value;
    },
  };
}

test('both picker actions edit the captured worktree without writing shared defaults', () => {
  const f = fixture();
  const a = f.read();
  f.target({ context: { repoId: 'repo', workerId: 'b' }, provider: 'codex' });
  a.setEffort('code', 'high');
  assert.equal(f.saved.get('a')?.effort, 'high');
  assert.equal(f.read().effort, 'medium');
  f.read().setModel('code', 'other-model', {
    id: 'other-model',
    efforts: ['medium'],
    label: 'Other',
  });
  assert.equal(f.saved.get('b')?.model, 'other-model');
  assert.equal(f.saved.get('a')?.model, 'default');
  assert.equal(f.globalWrites.length, 0);
  f.target();
  f.read().setEffort('code', 'low');
  assert.deepEqual(f.globalWrites, [['code', 'low']]);
});

test('model discovery uses the open conversation checkout and retained provider session', () => {
  const f = fixture();
  const context = { repoId: 'org/repo', workerId: 'account-routed-worker' };
  f.target({ context, provider: 'claude', resume: 'retained-session' });
  f.read();
  assert.deepEqual(f.discoveries[0], ['claude', true, context, 'retained-session']);
  f.target();
  f.read();
  assert.deepEqual(f.discoveries[1], ['codex', true, undefined, undefined]);
});

test('the picker edits a retained conversation provider instead of the new global provider', () => {
  const f = fixture();
  f.target({
    context: { repoId: 'repo', mode: 'in-place' },
    provider: 'claude',
    resume:
      'lucidity-session:' +
      Buffer.from(
        JSON.stringify({
          provider: 'claude',
          id: 'session',
          model: 'retained',
          effort: 'low',
        }),
      ).toString('base64url'),
  });
  const settings = f.read();
  assert.equal(settings.provider, 'claude');
  assert.equal(settings.model, 'retained');
  settings.setEffort('code', 'high');
  assert.equal(f.saved.get('main')?.provider, 'claude');
  assert.equal(f.saved.get('main')?.model, 'retained');
  assert.equal(f.globalWrites.length, 0);
});
