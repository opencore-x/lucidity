import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { CodeRequestSchema, type AgentModelOption } from '@lucidity/shared';
import type { Workspace } from './protocol';
import { RemoteWorkbench, type WorkbenchConnection } from './workbench';

test('composer resolves Claude aliases, preserves effort, and isolates late model discovery', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const repos = ['one', 'two', 'three', 'four'];
  const reads: { resolve(models: (AgentModelOption & { supportsFastMode?: boolean })[]): void; reject(error: Error): void }[] = [];
  const workbench = new RemoteWorkbench({
    view: { auth: 'signed-in', account: { id: 'fixture' }, connected: true, presence: {
      daemonConnected: true, readOnly: false, computer: { id: 'computer' },
      runtime: { features: ['code', 'models'], permissions: ['coding'], defaults: { code: 'claude' },
        providers: { claude: { auth: 'authenticated' }, codex: { auth: 'authenticated' } } },
    } },
    subscribe: () => () => {},
    client: { async request({ kind, provider }: { kind: string; provider?: string }) {
      if (kind === 'repos') return { kind, repos: repos.map(id => ({ id, allowInPlace: true })) };
      if (kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude', codeModel: '' } };
      if (kind === 'workspaces') return { kind, snapshot: { workers: [], openedCheckouts: repos } };
      assert.equal(kind, 'models');
      return new Promise((resolve, reject) => reads.push({ resolve: models => resolve({ kind, provider, models }), reject }));
    } },
  } as unknown as WorkbenchConnection, () => {});
  const pending = new Map<string, Promise<unknown>>();
  const requests: string[] = [];
  (globalThis as any).window = { lucidityCode: {
    request(method: string, input: { workspaceId: string; provider: string }) {
      assert.equal(method, 'providerModels');
      requests.push(input.workspaceId);
      const settled = workbench.call(method, input);
      pending.set(input.workspaceId, settled);
      return settled;
    },
  } };
  let renderer!: ReactTestRenderer;
  // Node renders the hook without Vite's stylesheet loader.
  const css = require.extensions['.css'];
  require.extensions['.css'] = () => {};
  try {
    const { ComposerModel } = await import('../renderer/ComposerModel.js');
    const { useComposerFast } = await import('../renderer/ComposerFast.js');
    workbench.reconcile();
    await workbench.refresh();
    const workspace = (repo: string) => workbench.snapshot.workspaces.find(ws => ws.repoId === repo)!;
    for (const repo of repos) await workbench.call('workspaceSettings', { workspaceId: workspace(repo).id });
    const choose = (repo: string, model: string, effort = 'auto', provider = 'claude') => workbench.call('settings',
      { workspaceId: workspace(repo).id, provider, model, effort, permissionMode: 'auto', runCommand: '' });
    await choose('one', 'opus', 'high');
    await choose('three', 'gpt-fixture', 'high', 'codex');
    await choose('four', 'default');
    let fast: ReturnType<typeof useComposerFast>;
    function Composer({ ws }: { ws: Workspace }) {
      fast = useComposerFast(ws, workbench.snapshot.workspaces);
      return createElement(ComposerModel, { workspace: ws, onClick() {} });
    }
    const update = async (repo: string) => act(async () => {
      const element = createElement(Composer, { ws: workspace(repo) });
      if (renderer) renderer.update(element); else renderer = create(element);
    });
    const labels = () => renderer.root.findAllByType('span').map(span => span.children.join(''));
    await update('one');
    reads[0]!.resolve([{ id: 'opus', label: 'Opus fixture', resolvedId: 'claude-opus-fixture', efforts: ['high'], supportsFastMode: true }]);
    await pending.get(workspace('one').id);
    await update('one');
    assert.deepEqual(labels(), ['claude-opus-fixture', 'high']);
    const supported = 'fastMode' in CodeRequestSchema.shape;
    assert.equal(fast!.option?.model, supported ? 'claude-opus-fixture' : undefined);
    await act(async () => fast.toggle());
    await choose('one', 'opus', 'low');
    await update('one');
    assert.equal(requests.length, 1, 'snapshots and effort edits reuse catalog metadata');
    assert.deepEqual(labels(), ['claude-opus-fixture', 'low']);
    assert.equal(!!fast!.input.fastMode, supported);
    await update('two');
    assert.deepEqual(labels(), ['Claude default', 'auto']);
    assert.equal(fast!.input.fastMode, undefined);
    await update('three');
    reads[1]!.resolve([{ id: 'default', resolvedId: 'claude-other', label: 'Default', efforts: [], supportsFastMode: true }]);
    await pending.get(workspace('two').id);
    await update('three');
    assert.equal(workspace('two').selectedModel?.resolvedId, 'claude-other');
    assert.deepEqual(labels(), ['gpt-fixture', 'high'], 'late replies cannot relabel a different provider');
    reads[2]!.resolve([{ id: 'gpt-fixture', label: 'gpt-fixture', efforts: [], supportsFastMode: false }]);
    await pending.get(workspace('three').id);
    await update('three');
    assert.equal(fast!.option, undefined, 'an unsupported model must not offer Fast');
    await update('one');
    assert.deepEqual(requests.slice(2), [workspace('three').id, workspace('one').id]);
    assert.equal(reads.length, 3, 'returning to a workspace reuses the workbench catalog');
    assert.deepEqual(labels(), ['claude-opus-fixture', 'low']);
    assert.equal(!!fast!.input.fastMode, supported);
    await update('four');
    reads[3]!.reject(new Error('offline'));
    await assert.rejects(pending.get(workspace('four').id)!, /offline/);
    await update('four');
    assert.deepEqual(labels(), ['Claude default', 'auto'], 'unavailable discovery must not invent a concrete model or effort');
    await update('one');
    await update('four');
    assert.deepEqual(requests.slice(5), [workspace('one').id, workspace('four').id]);
    reads[4]!.resolve([{ id: 'default', label: 'Default', resolvedId: 'claude-default-fixture', efforts: ['high'], defaultEffort: 'high' }]);
    await pending.get(workspace('four').id);
    await update('four');
    assert.deepEqual(labels(), ['claude-default-fixture', 'auto'], 'catalog recommendations must not replace automatic effort');
    assert.equal(fast!.option, undefined, 'unknown support stays hidden');
  } finally {
    await act(async () => renderer?.unmount());
    if (css) require.extensions['.css'] = css;
    else delete require.extensions['.css'];
    workbench.close();
    delete (globalThis as any).window;
  }
});
