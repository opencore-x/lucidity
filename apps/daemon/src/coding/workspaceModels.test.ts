import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { ProviderRouter, encodeSession, type AgentExecutor, type ExecutorRunInput } from '@lucidity/runtime';
import { WorkspaceCommandSchema } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';
import { runCodeTurn } from './runCodeTurn.js';

// No inference or real worktree changes: capture the production coding pipeline's provider inputs.
test('worktree model choices survive restart and only affect that conversation and provider', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lucid-worktree-models-'));
  mkdirSync(join(root, '.git'));
  const path = join(root, 'runtime.sqlite');
  let store = new RuntimeStore(path);
  const repos = [{ id: 'repo', path: root }];
  let registry = new WorkspaceRegistry(store, () => repos);
  const [a, b] = [uuidv7(), uuidv7()];
  const calls: ExecutorRunInput[] = [];
  const engine: AgentExecutor = {
    name: 'capture', async run() { throw new Error('Use streaming'); },
    async *runStream(input) { calls.push(input); yield { type: 'done', text: 'ok', sessionId: input.resume ?? 'new-session' }; },
  };
  const defaults = { provider: 'codex' as const, model: 'original-model', effort: 'medium' };
  const router = new ProviderRouter({ claude: engine, codex: engine }, () => defaults);
  const save = (workerId: string | undefined, model: string, effort: 'high' | 'low', provider: 'codex' | 'claude' = 'codex') =>
    registry.command(WorkspaceCommandSchema.parse({ action: 'save-model-settings', repoId: 'repo', workerId,
      checkout: !workerId, provider, modelPreferences: { provider, model, effort } }));
  const run = async (workerId?: string, provider: 'codex' | 'claude' = 'codex') => {
    const request = { id: uuidv7(), repoId: 'repo', workerId, mode: 'in-place' as const, prompt: 'Continue',
      resume: encodeSession({ provider, id: workerId ?? 'main', model: 'retained-model', effort: 'low' }) };
    const sent: any[] = [];
    await runCodeTurn(request, {
      repos, executor: router, allowInPlace: true, model: defaults.model, effort: defaults.effort,
      modelPreferences: registry.modelPreferences(request, defaults.provider), send: event => sent.push(event),
      prepareWorkspace: async () => ({ path: root, branch: 'fixture', mode: 'worktree' }),
    });
    assert.ok(sent.some(event => event.type === 'done'), JSON.stringify(sent));
    return calls.at(-1)!;
  };
  try {
    for (const workerId of [a!, b!]) store.set('workers', workerId, {
      workerId, repoId: 'repo', conversationId: conversationKey({ kind: 'code', repoId: 'repo', workerId }),
      workspaceId: workerId, title: workerId, state: 'ready', createdAt: '', updatedAt: '',
    });
    const first = await run(a);
    await save(a, 'chosen-model', 'high');
    assert.equal(first.effort, 'medium', 'already-started input is unchanged');
    assert.equal((await run(a)).model, 'chosen-model');
    assert.equal(calls.at(-1)?.effort, 'high');
    assert.equal((await run(b)).model, 'original-model');
    assert.equal(calls.at(-1)?.effort, 'medium');
    assert.equal((await run()).model, 'original-model');
    await save(undefined, 'main-model', 'low');
    assert.equal((await run()).model, 'main-model');
    assert.equal((await run(a)).model, 'chosen-model');
    assert.equal((await run(a, 'claude')).model, 'retained-model');
    await save(a, 'claude-choice', 'high', 'claude');
    assert.equal((await run(a, 'claude')).model, 'claude-choice');
    assert.equal((await run(a)).model, 'chosen-model');
    store.close();
    store = new RuntimeStore(path);
    registry = new WorkspaceRegistry(store, () => repos);
    const read = await registry.command({ action: 'model-settings', repoId: 'repo', workerId: a, provider: 'codex' });
    assert.deepEqual(read.modelPreferences, { provider: 'codex', model: 'chosen-model', effort: 'high' });
    assert.equal((await run(a)).model, 'chosen-model');
    assert.equal((await registry.command({ action: 'model-settings', repoId: 'repo', workerId: b, provider: 'codex' })).modelPreferences, null);
    await assert.rejects(registry.command({ action: 'save-model-settings', repoId: 'repo', workerId: uuidv7(), provider: 'codex', modelPreferences: read.modelPreferences! }), /not registered/);
    await assert.rejects(registry.command({ action: 'save-model-settings', repoId: 'other', workerId: a, provider: 'codex', modelPreferences: read.modelPreferences! }), /not available/);
    await assert.rejects(registry.command({ action: 'save-model-settings', repoId: 'repo', workerId: a, provider: 'claude', modelPreferences: read.modelPreferences! }), /match/);
    assert.deepEqual(defaults, { provider: 'codex', model: 'original-model', effort: 'medium' });
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
