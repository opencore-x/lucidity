import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useHistoryScroll } from '../components/code/use-history-scroll';
import type { OlderHistory } from './historyPages';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('history scroll waits for upward input, coalesces a gesture, and leaves short history reachable', async t => {
  let requests = 0;
  let input!: ReturnType<typeof useHistoryScroll>;
  let root!: ReactTestRenderer;
  const load = () => { requests++; };
  const history: OlderHistory = { scope: 'main', status: 'ready', load };
  function Probe(props: { history: OlderHistory; allRowsVisible: boolean }) {
    input = useHistoryScroll(props.history, props.allRowsVisible);
    return null;
  }
  await act(() => { root = create(React.createElement(Probe, { history, allRowsVisible: true })); });
  t.after(async () => act(() => root.unmount()));
  await act(() => {
    input.observe(0, 1800, 600); // Initial native layout at the top before bottom pinning.
    input.observe(1200, 1800, 600);
    input.start(150);
    input.observe(230, 1800, 600); // Dragging toward newer rows.
    input.stop();
  });
  assert.equal(requests, 0);
  assert.equal(input.showControl, false);

  await act(() => {
    input.start(350);
    for (const offset of [320, 260, 200, 100, 20]) input.observe(offset, 1800, 600);
    input.stop();
  });
  assert.equal(requests, 1);

  await act(() => {
    input.start(120);
    root.update(React.createElement(Probe, { history: { ...history, scope: 'worker' }, allRowsVisible: true }));
  });
  await act(() => input.observe(20, 1800, 600));
  assert.equal(requests, 1, 'an old gesture cannot page a new conversation');

  await act(() => {
    input.stop();
    input.observe(0, 300, 600);
  });
  assert.equal(input.showControl, true, 'a page can be requested without any vertical scroll');
  await act(() => {
    root.update(React.createElement(Probe, { history: { ...history, status: 'error' }, allRowsVisible: true }));
  });
  await act(() => {
    input.start(350);
    input.observe(10, 1800, 600);
  });
  assert.equal(requests, 1, 'failure waits for the explicit retry');
  assert.equal(input.showControl, true);
});
