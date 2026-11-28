import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useExplorerView } from '../renderer/useExplorerView.js';
import { activityOverviews } from '../renderer/activityResources.js';

test('Files waits for Activity, with manual selection and conversation isolation', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  activityOverviews.clear();
  let state!: ReturnType<typeof useExplorerView>;
  function View({ id, visible = true }: { id: string; visible?: boolean }) { state = useExplorerView(id, visible); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(View, { id: 'one:0' })); });
    assert.equal(state.view, 'files');
    assert.equal(state.watchActivity, true);
    await act(async () => { state.activityReady(); });
    assert.equal(state.view, 'activity');
    assert.equal(state.automaticActivity, true);
    await act(async () => { renderer.update(createElement(View, { id: 'one:0', visible: false })); });
    await act(async () => { renderer.update(createElement(View, { id: 'one:0' })); });
    assert.equal(state.view, 'files', 'an uncached panel still waits for its summary');
    await act(async () => { state.activityReady(); });
    assert.equal(state.view, 'activity');
    await act(async () => { state.setView('files'); });
    assert.equal(state.watchActivity, false);
    await act(async () => { state.activityReady(); });
    assert.equal(state.view, 'files', 'later updates cannot steal a manual tab');
    await act(async () => { renderer.update(createElement(View, { id: 'two:0' })); });
    assert.equal(state.view, 'files');
    const oldReady = state.activityReady;
    await act(async () => { state.setView('changes'); });
    await act(async () => { renderer.update(createElement(View, { id: 'one:1' })); });
    await act(async () => { oldReady(); });
    assert.equal(state.view, 'files', 'a late reply cannot switch another conversation');
    assert.equal(state.automaticActivity, false);
    await act(async () => { state.setView('activity'); });
    assert.equal(state.view, 'activity', 'Activity remains available to inspect failures or retry');
    assert.equal(state.watchActivity, true);
    await act(async () => { renderer.update(createElement(View, { id: 'two:0' })); });
    assert.equal(state.view, 'changes', 'returning preserves the manual choice');
  } finally { await act(async () => { renderer?.unmount(); }); activityOverviews.clear(); }
});

test('cached Activity returns immediately without overriding manual tabs or a new conversation revision', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const overview = { title: 'Saved activity', summary: 'Keep this visible.', sourceVersion: 1 as const, updatedAt: new Date().toISOString(), topics: [] };
  activityOverviews.set('one:0', { status: 'ready', overview });
  let state!: ReturnType<typeof useExplorerView>;
  function View({ id, visible = true }: { id: string; visible?: boolean }) { state = useExplorerView(id, visible); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(View, { id: 'one:0' })); });
    assert.equal(state.view, 'activity');
    await act(async () => { renderer.update(createElement(View, { id: 'two:0' })); });
    assert.equal(state.view, 'files');
    await act(async () => { renderer.update(createElement(View, { id: 'one:0' })); });
    assert.equal(state.view, 'activity');
    await act(async () => { renderer.update(createElement(View, { id: 'one:0', visible: false })); });
    await act(async () => { renderer.update(createElement(View, { id: 'one:0' })); });
    assert.equal(state.view, 'activity');
    await act(async () => { state.setView('changes'); });
    assert.equal(state.view, 'changes');
    await act(async () => { renderer.update(createElement(View, { id: 'one:1' })); });
    assert.equal(state.view, 'files');
    activityOverviews.clear();
    await act(async () => { renderer.update(createElement(View, { id: 'two:0' })); });
    assert.equal(state.view, 'files');
  } finally { await act(async () => renderer?.unmount()); activityOverviews.clear(); }
});
