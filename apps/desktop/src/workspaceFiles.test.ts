import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

test('file trees appear before slow Git, survive Git failures and return immediately from cache', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const events = new EventTarget();
  (globalThis as any).document = { hidden: false, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) };
  const requests: string[] = [];
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  (globalThis as any).window = { lucidityCode: { request: (method: string, input: { workspaceId: string }) => new Promise((resolve, reject) => {
    requests.push(`${input.workspaceId}:${method}`);
    pending.set(`${input.workspaceId}:${method}`, { resolve, reject });
  }) } };
  const { useWorkspaceFiles } = await import('../renderer/useWorkspaceFiles.js');
  const { clearFileResources } = await import('../renderer/fileResources.js');
  clearFileResources();
  let state!: ReturnType<typeof useWorkspaceFiles>;
  function View({ id, visible = true }: { id: string; visible?: boolean }) { state = useWorkspaceFiles(id, true, visible); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(View, { id: 'one', visible: false })); });
    await act(async () => { t.mock.timers.tick(30_000); });
    assert.equal(requests.length, 0, 'hidden tools do not fetch');
    await act(async () => { renderer.update(createElement(View, { id: 'one' })); });
    assert.equal(state.fileStatus, 'loading');
    await act(async () => { pending.get('one:files')!.resolve({ paths: ['first.ts'], truncated: false }); });
    assert.deepEqual(state.files, ['first.ts']);
    assert.equal(state.fileStatus, 'ready');
    assert.equal(state.gitStatus, 'loading');
    await act(async () => { pending.get('one:changes')!.reject(Error('Git is unavailable')); });
    assert.equal(state.gitStatus, 'error'); assert.equal(state.fileError, undefined);
    assert.deepEqual(state.files, ['first.ts']);
    await act(async () => { renderer.update(createElement(View, { id: 'two' })); });
    assert.deepEqual(state.files, []);
    await act(async () => { renderer.update(createElement(View, { id: 'one' })); });
    assert.equal(state.fileStatus, 'ready'); assert.deepEqual(state.files, ['first.ts']);
    await act(async () => { pending.get('two:files')!.resolve({ paths: ['other.ts'], truncated: false }); });
    assert.deepEqual(state.files, ['first.ts'], 'late replies cannot replace the current repository');
    await act(async () => { state.setFiles(files => [...files, 'created.ts']); });
    await act(async () => { pending.get('one:files')!.resolve({ paths: ['first.ts'], truncated: false }); });
    assert.deepEqual(state.files, ['first.ts', 'created.ts'], 'an older index cannot erase a just-created file');
    await act(async () => { pending.get('one:changes')!.resolve({ files: [], branch: 'main', head: 'abc' }); });
    await act(async () => { renderer.update(createElement(View, { id: 'one', visible: false })); });
    const hiddenCount = requests.length;
    await act(async () => { t.mock.timers.tick(30_000); events.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(requests.length, hiddenCount, 'closing the tools stops their polling');
    assert.deepEqual(state.files, ['first.ts', 'created.ts']);
    await act(async () => { renderer.update(createElement(View, { id: 'one' })); });
    assert.equal(requests.length, hiddenCount + 2, 'opening tools refreshes files and Git');
    assert.equal(state.fileStatus, 'ready', 'cached content stays visible while refreshing');
    (globalThis as any).document.hidden = true;
    await act(async () => { t.mock.timers.tick(30_000); });
    assert.equal(requests.length, hiddenCount + 2);
  } finally { await act(async () => renderer?.unmount()); clearFileResources(); delete (globalThis as any).window; delete (globalThis as any).document; }
});
