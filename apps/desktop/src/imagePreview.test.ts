import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

test('reopening a preview uses its cached bytes immediately and isolates repositories', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const events = new EventTarget();
  (globalThis as any).document = { hidden: false, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) };
  let calls = 0;
  (globalThis as any).window = { lucidityCode: { request: async (_method: string, input: { path: string }) => {
    calls++; return { path: input.path, dataUrl: 'data:image/png;base64,fixture' };
  } } };
  const { ImagePreview } = await import('../renderer/ImagePreview.js');
  const { clearFileResources } = await import('../renderer/fileResources.js');
  let renderer!: ReactTestRenderer;
  const props = { workspaceId: 'one', path: 'image.png', available: true };
  try {
    clearFileResources();
    await act(async () => { renderer = create(createElement(ImagePreview, props)); });
    assert.equal(renderer.root.findByType('img').props.src, 'data:image/png;base64,fixture');
    assert.equal(calls, 1);
    await act(async () => renderer.unmount());
    await act(async () => { renderer = create(createElement(ImagePreview, props)); });
    assert.equal(renderer.root.findByType('img').props.src, 'data:image/png;base64,fixture');
    assert.equal(calls, 1, 'reopening within the freshness window does not download the preview again');
    await act(async () => renderer.unmount());
    await act(async () => { renderer = create(createElement(ImagePreview, { ...props, workspaceId: 'another-account' })); });
    assert.equal(calls, 2);
  } finally { await act(async () => renderer?.unmount()); clearFileResources(); delete (globalThis as any).window; delete (globalThis as any).document; }
});
