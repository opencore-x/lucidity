import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AgentModelOption } from '@lucidity/shared';
import type { Workspace } from './protocol';

test('composer resolves Claude aliases, preserves effort, and isolates late model discovery', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const requests: { workspaceId: string; provider: string; resolve(models: AgentModelOption[]): void; reject(error: Error): void }[] = [];
  (globalThis as any).window = { lucidityCode: {
    request(method: string, input: { workspaceId: string; provider: string }) {
      assert.equal(method, 'providerModels');
      return new Promise<AgentModelOption[]>((resolve, reject) => requests.push({ ...input, resolve, reject }));
    },
  } };
  const { ComposerModel } = await import('../renderer/ComposerModel.js');
  const workspace = (id: string, model: string, effort?: string, provider = 'claude') => ({ id, model, effort, provider } as Workspace);
  let renderer!: ReactTestRenderer;
  const update = async (ws: Workspace) => act(async () => {
    const element = createElement(ComposerModel, { workspace: ws, onClick() {} });
    if (renderer) renderer.update(element); else renderer = create(element);
  });
  const labels = () => renderer.root.findAllByType('span').map(span => span.children.join(''));
  try {
    await update(workspace('one', 'opus', 'high'));
    await act(async () => requests[0]!.resolve([{ id: 'opus', label: 'Opus fixture', resolvedId: 'claude-opus-fixture', efforts: ['high'] }]));
    assert.deepEqual(labels(), ['claude-opus-fixture', 'high']);
    await update(workspace('one', 'opus', 'low'));
    assert.equal(requests.length, 1, 'snapshots and effort edits reuse catalog metadata');
    assert.deepEqual(labels(), ['claude-opus-fixture', 'low']);
    await update(workspace('two', '', undefined));
    assert.deepEqual(labels(), ['Claude default', 'auto']);
    await update(workspace('three', 'gpt-fixture', 'high', 'codex'));
    await act(async () => requests[1]!.resolve([{ id: 'default', resolvedId: 'claude-other', label: 'Default', efforts: [] }]));
    assert.deepEqual(labels(), ['gpt-fixture', 'high'], 'late replies cannot relabel a different provider');
    await update(workspace('one', 'opus', 'high'));
    // The workbench caches catalogs and expires them on reload or disconnect, so the composer asks again.
    assert.deepEqual(requests.slice(2).map(request => request.workspaceId), ['one']);
    assert.deepEqual(labels(), ['claude-opus-fixture', 'high'], 'the known model stays labelled while the host answers');
    await update(workspace('four', 'default'));
    await act(async () => requests[3]!.reject(new Error('offline')));
    assert.deepEqual(labels(), ['Claude default', 'auto'], 'unavailable discovery must not invent a concrete model or effort');
    await update(workspace('one', 'opus', 'high'));
    await update(workspace('four', 'default'));
    assert.deepEqual(requests.slice(4).map(request => request.workspaceId), ['one', 'four']);
    await act(async () => requests[5]!.resolve([{ id: 'default', label: 'Default', resolvedId: 'claude-default-fixture', efforts: ['high'], defaultEffort: 'high' }]));
    assert.deepEqual(labels(), ['claude-default-fixture', 'auto'], 'catalog recommendations must not replace automatic effort');
  } finally {
    await act(async () => renderer?.unmount());
    delete (globalThis as any).window;
  }
});
