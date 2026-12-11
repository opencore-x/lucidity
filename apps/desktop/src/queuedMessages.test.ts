import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Workspace } from './protocol';

let QueuedMessages: typeof import('../renderer/QueuedMessages')['QueuedMessages'];
before(async () => {
  // Participant profiles use the renderer bridge, even when these rows have no sender.
  (globalThis as any).window = { lucidityCode: {
    platform: 'darwin',
    request: async () => { throw new Error('Unexpected bridge request in queue fixture'); },
    subscribe: () => () => {},
  } };
  ({ QueuedMessages } = await import('../renderer/QueuedMessages'));
});
after(() => { delete (globalThis as any).window; });

test('queued attachments have readable labels even without a caption', () => {
  const render = (queue: Workspace['queue']) => renderToStaticMarkup(createElement(QueuedMessages, {
    workspace: { queue } as Workspace, onAction: async () => {}, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {},
  }));
  const mixed = render([{ id: 'mixed', text: 'Review these attachments', imageCount: 2, fileNames: ['report.PDF', 'notes.txt'] }]);
  assert.match(mixed, /aria-label="2 images"/);
  assert.match(mixed, /aria-label="1 PDF"/);
  assert.match(mixed, /aria-label="1 file"/);
  assert.ok(mixed.indexOf('queue-attachments') < mixed.indexOf('Review these attachments'));
  assert.doesNotMatch(mixed, /report\.PDF|notes\.txt/);
  assert.match(render([{ id: 'image-only', text: '', imageCount: 1 }]), /aria-label="1 image"/);
  assert.match(render([{ id: 'image-only', text: '', imageCount: 1 }]), />1 image<\/span>/);
  assert.doesNotMatch(render([{ id: 'text', text: 'No attachment' }]), /queue-attachments/);
});

test('collapsing the queue keeps its live header and controls without changing queued work', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const workspace = { id: 'one', writable: true, canSend: true, canPauseQueue: true,
    queue: [{ id: 'first', text: 'First follow-up' }] } as Workspace;
  const calls: string[] = [];
  const props = { workspace, batchMode: false, onBatchMode: async () => { calls.push('batch'); },
    onAction: async () => { calls.push('action'); }, onQueuePaused: async () => { calls.push('pause'); } };
  let renderer!: ReactTestRenderer;
  const toggle = () => renderer.root.findByProps({ className: 'icon-button queue-toggle' });
  const content = () => renderer.root.findByProps({ className: 'queue-messages' });
  try {
    await act(async () => { renderer = create(createElement(QueuedMessages, props)); });
    const originalRow = renderer.root.findByProps({ className: 'queue-message' });
    assert.equal(toggle().props['aria-expanded'], true);
    assert.equal(toggle().props['aria-controls'], content().props.id);
    await act(async () => { toggle().props.onClick(); });
    assert.equal(content().props.hidden, true);
    assert.equal(toggle().props['aria-expanded'], false);
    await act(async () => { renderer.update(createElement(QueuedMessages, { ...props, workspace: {
      ...workspace, queuePaused: true, queueManuallyPaused: true,
      queue: [...workspace.queue, { id: 'second', text: 'New follow-up' }],
    } })); });
    assert.equal(content().props.hidden, true, 'new messages do not reopen a hidden queue');
    assert.match(renderer.root.findByProps({ className: 'queue-heading-status' }).children.join(''), /Paused queue · 2/);
    assert.equal(renderer.root.findAllByType('button').some(button => button.props['aria-label'] === 'Resume queue'), true);
    assert.ok(renderer.root.findByProps({ role: 'switch' }), 'Batch stays reachable in the header');
    await act(async () => { toggle().props.onClick(); });
    assert.equal(content().props.hidden, false);
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' })[0], originalRow, 'previews stay mounted across collapse');
    assert.deepEqual(calls, [], 'collapse only changes presentation');
  } finally { await act(async () => renderer?.unmount()); }
});

test('queued actions serialize before rerender, retain messages until confirmed and allow retry', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const workspace = { id: 'one', writable: true, canSend: true, hasActiveTurn: true, canSteerQueued: true, canEditQueued: true, canPauseQueue: true, canBatch: true, queuePaused: false,
    queue: [{ id: 'first', text: 'First follow-up' }, { id: 'second', text: 'Second follow-up' }] } as Workspace;
  const requests: string[] = [];
  let finish!: () => void;
  const onAction = async (action: string, id: string) => {
    requests.push(`${action}:${id}`);
    // The parent reports failures as a toast and resolves without changing the queue.
    await new Promise<void>(resolve => { finish = resolve; });
  };
  let renderer!: ReactTestRenderer;
  const buttons = (label: string) => renderer.root.findAllByType('button').filter(b => b.props['aria-label'] === label);
  try {
    await act(async () => { renderer = create(createElement(QueuedMessages, { workspace, onAction, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {} })); });
    const send = buttons('Send to current turn')[0].props.onClick;
    const removeOther = buttons('Remove queued message')[1].props.onClick;
    await act(async () => { send(); send(); removeOther(); });
    assert.deepEqual(requests, ['steerQueued:first'], 'same-tick repeat clicks cannot start another action');
    assert.ok(renderer.root.findAllByType('button').filter(b => b.props['aria-expanded'] === undefined).every(b => b.props.disabled));
    assert.equal(renderer.root.findByProps({ className: 'queue' }).props['aria-busy'], true);
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 2);
    await act(async () => { finish(); });
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 2, 'no optimistic removal on error');
    assert.ok(renderer.root.findAllByType('button').every(b => !b.props.disabled));
    await act(async () => { buttons('Send to current turn')[0].props.onClick(); });
    assert.deepEqual(requests, ['steerQueued:first', 'steerQueued:first']);
    await act(async () => {
      renderer.update(createElement(QueuedMessages, { workspace: { ...workspace, queue: workspace.queue.slice(1) }, onAction, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {} }));
      finish();
    });
    assert.equal(renderer.root.findAllByProps({ className: 'queue-message' }).length, 1);
    await act(async () => { buttons('Remove queued message')[0].props.onClick(); });
    assert.equal(requests.at(-1), 'dropQueued:second', 'the remaining row retains its own identity');
    await act(async () => { finish(); });
  } finally { await act(async () => renderer?.unmount()); }
});

test('pending queue deliveries show their status and keep recovery actions reachable', () => {
  const render = (retryable: boolean) => renderToStaticMarkup(createElement(QueuedMessages, {
    workspace: { writable: true, canEditQueued: true, queue: [{ id: 'pending', text: 'Next instruction', pending: true,
      delivery: { id: 'pending', label: retryable ? 'Delivery needs attention' : 'Sending to Mac mini…', retryable } }] } as Workspace,
    onAction: async () => {}, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {},
  }));
  const pending = render(false);
  assert.match(pending, /Sending to Mac mini/);
  assert.match(pending, /<button(?=[^>]*aria-label="Edit queued message")(?=[^>]*disabled)[^>]*>/);
  assert.doesNotMatch(pending, />Try again</);
  const held = renderToStaticMarkup(createElement(QueuedMessages, {
    workspace: { writable: true, canEditQueued: true, queue: [{ id: 'pending', text: 'Next instruction', pending: true,
      delivery: { id: 'pending', label: 'Sending to Mac mini…', retryable: false, transient: true } }] } as Workspace,
    onAction: async () => {}, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {},
  }));
  assert.doesNotMatch(held, /Sending to Mac mini/, 'a plain send shows the normal heading until it has taken a few seconds');
  assert.match(held, /Up next/);
  const failed = render(true);
  assert.match(failed, /Delivery needs attention/);
  assert.match(failed, />Try again</);
  assert.match(failed, />Remove</);
});


test('batch toggle is off by default, serializes changes and waits for acknowledgement', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const workspace = { id: 'one', writable: true, canSend: true, hasActiveTurn: true, canSteerQueued: true, canBatch: true,
    queue: [{ id: 'edit', text: 'Next edit' }] } as Workspace;
  let finish!: () => void;
  const calls: boolean[] = [];
  const onBatchMode = async (enabled: boolean) => { calls.push(enabled); await new Promise<void>(resolve => { finish = resolve; }); };
  const props = { workspace, onAction: async () => {}, onQueuePaused: async () => {}, batchMode: false, onBatchMode };
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(QueuedMessages, props)); });
    const toggle = () => renderer.root.findByProps({ role: 'switch' });
    assert.equal(toggle().props['aria-checked'], false);

    const click = toggle().props.onClick;
    await act(async () => { click(); click(); });
    assert.deepEqual(calls, [true]);
    assert.equal(toggle().props.disabled, true);
    assert.equal(toggle().props['aria-checked'], false);
    await act(async () => { finish(); });
    assert.equal(toggle().props['aria-checked'], false, 'a rejected parent operation does not flip the switch');
    await act(async () => { renderer.update(createElement(QueuedMessages, { ...props, batchMode: true, workspace: { ...workspace, queue: [] } })); });
    assert.equal(renderer.toJSON(), null, 'hide the entire bar when the queue drains, even during a batch');
    await act(async () => { renderer.update(createElement(QueuedMessages, { ...props, batchMode: true })); });
    assert.equal(toggle().props['aria-checked'], true);
    assert.equal(toggle().props.disabled, false, 'can finish the batch when queued messages return');
  } finally { await act(async () => renderer?.unmount()); }
});


test('generated pasted text is a queue preview, not a file label or synthetic prompt', () => {
  const workspace = { id: 'one', queue: [{ id: 'paste', text: 'Please read the attached files.',
    fileNames: ['Pasted text (12097 characters).txt'] }] } as Workspace;
  const markup = renderToStaticMarkup(createElement(QueuedMessages, {
    workspace, onAction: async () => {}, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {},
  }));
  assert.ok(markup.includes('queued-pasted-text'));
  assert.ok(!markup.includes('Please read the attached files.'));
  assert.ok(!markup.includes('12097 characters'));
  assert.ok(!markup.includes('queue-attachments'));
});

test('queue pause waits for confirmation, serializes clicks and exposes resume beside Batch', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const workspace = { id: 'one', writable: true, canSend: true, canPauseQueue: true, queuePaused: false,
    queue: [{ id: 'edit', text: 'Next edit' }] } as Workspace;
  let finish!: () => void;
  const calls: boolean[] = [];
  const props = { workspace, onAction: async () => {}, batchMode: false, onBatchMode: async () => {},
    onQueuePaused: async (paused: boolean) => { calls.push(paused); await new Promise<void>(resolve => { finish = resolve; }); } };
  let renderer!: ReactTestRenderer;
  const button = (label: string) => renderer.root.findAllByType('button').find(b => b.props['aria-label'] === label)!;
  try {
    await act(async () => { renderer = create(createElement(QueuedMessages, props)); });
    const click = button('Pause queue').props.onClick;
    await act(async () => { click(); click(); });
    assert.deepEqual(calls, [true]);
    assert.ok(renderer.root.findAllByType('button').filter(b => b.props['aria-expanded'] === undefined).every(b => b.props.disabled));
    await act(async () => { finish(); });
    assert.ok(button('Pause queue'), 'a failed parent request keeps the confirmed state');
    await act(async () => { renderer.update(createElement(QueuedMessages, { ...props,
      workspace: { ...workspace, queuePaused: true, queueManuallyPaused: true } })); });
    assert.ok(button('Resume queue'));
    await act(async () => { button('Resume queue').props.onClick(); });
    assert.deepEqual(calls, [true, false]);
    await act(async () => { finish(); });
    await act(async () => { renderer.update(createElement(QueuedMessages, { ...props, workspace: { ...workspace, canPauseQueue: false } })); });
    assert.equal(button('Pause queue').props.disabled, true, 'old or disconnected computers cannot promise a pause');
  } finally { await act(async () => renderer?.unmount()); }
});


test('agent requests offer a read-only viewer even without queue editing permission', () => {
  for (const kind of [undefined, 'team-request'] as const) {
    const html = renderToStaticMarkup(createElement(QueuedMessages, {
      workspace: { queue: [{ id: 'agent', text: 'Agent request', agentHandoff: { sender: 'Main', message: 'Full request', kind } }], writable: false, canEditQueued: false } as Workspace,
      onAction: async () => { throw new Error('Viewing must not mutate the queue'); }, onQueuePaused: async () => {}, batchMode: false, onBatchMode: async () => {},
    }));
    assert.doesNotMatch(html, /aria-label="Edit queued message"/);
    assert.match(html, /<button[^>]*aria-label="View full agent message"/);
    assert.doesNotMatch(html, /<button[^>]*disabled[^>]*aria-label="View full agent message"/);
  }
});
