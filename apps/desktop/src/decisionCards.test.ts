import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { DecisionSetSchema, pendingChanges, type WorkspaceRun } from '@lucidity/shared';
import { conversationView, mergeRun, type ConversationRun } from './conversation.js';
import { conversationDecisions, decisionAction, openDeck, type Deck } from './decisionDeck.js';
import { DecisionStore } from './decisionStore.js';
import type { DesktopBridge } from './protocol.js';
import { DecisionDock } from '../renderer/DecisionDock';

const requestId = '01900000-0000-7000-8000-000000000001';
const [push, fade, weekly, done] = ['a', 'b', 'c', 'd'].map(letter => `01900000-0000-7000-8000-00000000000${letter}`);
const set = DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000ee', title: 'Task cleanup',
  groups: [
    { id: 'built', title: 'Already built',
      choices: [{ id: 'keep', label: 'Keep' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
      items: [
        { id: 'push', title: '#272 Push alerts from the computer', taskId: push, reason: 'Push reaches the phone.', warning: 'Built in part.', suggested: 'close', comment: 'Closed after checking.' },
        { id: 'fade', title: 'Scroll-edge fade', taskId: fade },
        { id: 'weekly', title: 'Weekly review', taskId: weekly },
        { id: 'done', title: 'Already finished', taskId: done },
      ] },
    { id: 'ask', title: 'Questions', choices: [{ id: 'yes', label: 'Yes' }], items: [{ id: 'ship', title: 'Ship it?', detail: 'Longer text.' }] },
  ],
});

const run = (frames: WorkspaceRun['frames'], terminated = false): WorkspaceRun => ({ requestId, prompt: 'Clean up my tasks', frames, terminated });

function computer() {
  const tasks: Record<string, { status: string; recurringFrequency: string | null }> = {
    [push]: { status: 'pending', recurringFrequency: null }, [fade]: { status: 'in_progress', recurringFrequency: null },
    [weekly]: { status: 'pending', recurringFrequency: 'weekly' }, [done]: { status: 'completed', recurringFrequency: null },
  };
  const calls: [string, any][] = [], comments: any[] = [], failures = new Set<string>();
  const bridge = { async request(method: string, input: any) {
    calls.push([method, input]);
    if (failures.delete(`${method}:${input.id}`)) throw Error(`Error invoking remote method 'code:request': Error: Tasks request failed (503).`);
    if (method === 'taskGet') return { id: input.id, ...tasks[input.id] };
    if (method === 'taskComplete') { tasks[input.id].status = input.state; return { id: input.id, ...tasks[input.id] }; }
    if (method === 'taskCommentCreate') { comments.push(input); return {}; }
    if (method === 'taskComments') return comments.filter(comment => comment.id === input.id);
    if (method === 'taskUpdate') { Object.assign(tasks[input.id], input.changes); return { id: input.id, ...tasks[input.id] }; }
    throw Error(`Unexpected request: ${method}`);
  } } as unknown as DesktopBridge;
  const completions = () => calls.filter(([method]) => method === 'taskComplete').map(([, input]) => `${input.id}:${input.state}`);
  return { bridge, tasks, calls, comments, failures, completions };
}

function memory() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

const text = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(text).join('');
const buttons = (renderer: ReactTestRenderer) => renderer.root.findAllByType('button');
const button = (renderer: ReactTestRenderer, name: string) => {
  const found = buttons(renderer).find(node => (node.props['aria-label'] ?? text(node)) === name);
  assert.ok(found, `button "${name}" among ${buttons(renderer).map(node => node.props['aria-label'] ?? text(node)).join(', ')}`);
  return found;
};
const heading = (renderer: ReactTestRenderer) => text(renderer.root.findByType('h3'));
const where = (renderer: ReactTestRenderer) => text(renderer.root.findByProps({ className: 'decision-where' }));

test('decision frames fold into the reply, replay the same and ignore invalid or repeated sets', () => {
  const frames = [
    { seq: 1, type: 'delta', text: 'I checked them.' },
    { seq: 2, type: 'decisions', requestId, set },
    { seq: 3, type: 'decisions', requestId, set: { ...set, groups: [] } },
    { seq: 4, type: 'decisions', requestId, set },
    { seq: 5, type: 'done', text: 'I checked them.' },
  ];
  let live: ConversationRun | undefined;
  for (const frame of [...frames, frames[1]]) live = mergeRun(live, run([frame]));
  const reply = conversationView('workspace', [live!]).messages.at(-1)!;
  assert.deepEqual(reply.decisions, [set]);
  assert.deepEqual(conversationView('workspace', [live!]), conversationView('workspace', [mergeRun(run(frames, true), run(frames, true))]));
  assert.equal(conversationView('workspace', [run([{ seq: 1, type: 'done', text: 'None' }], true)]).messages.at(-1)?.decisions, undefined);

  const only = conversationView('workspace', [run([{ seq: 1, type: 'decisions', requestId, set }, { seq: 2, type: 'done', text: '' }], true)]).messages.at(-1)!;
  assert.equal(only.role, 'assistant');
  assert.equal(only.text, '');
  assert.deepEqual(only.decisions, [set]);

  const steered: ConversationRun = { ...run([{ seq: 1, type: 'decisions', requestId, set }, { seq: 2, type: 'delta', text: 'After' }]),
    steering: [{ id: '01900000-0010-7000-8000-000000000001', prompt: 'Also check notes', afterSeq: 1 }] };
  const messages = conversationView('workspace', [steered]).messages;
  assert.deepEqual(messages.map(message => message.decisions?.length ?? 0), [0, 1, 0, 0]);
  assert.deepEqual(conversationDecisions(messages), [set]);
});

test('cards advance as they are marked by button or key, keep marks per account and write nothing', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const { bridge, calls } = computer(), storage = memory();
  const store = new DecisionStore('alice', bridge, storage);
  const reports: string[] = [];
  let latest!: Deck, renderer!: ReactTestRenderer;
  function Harness() {
    const [deck, setDeck] = useState(() => openDeck(set, store.record(set.id).state));
    latest = deck;
    return createElement(DecisionDock, { set, deck, store, active: true, onDeck: setDeck, onReport: (value: string) => reports.push(value) });
  }
  const key = async (value: string, extra: Record<string, unknown> = {}) => act(async () => {
    renderer.root.findByType('section').props.onKeyDown({ key: value, preventDefault() {}, stopPropagation() {}, ...extra });
  });
  const press = async (name: string) => act(async () => { button(renderer, name).props.onClick(); });
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    assert.equal(where(renderer), 'Already built · 1 of 4');
    assert.equal(heading(renderer), '#272 Push alerts from the computer');
    assert.match(text(renderer.root), /Suggested: Close task\. Push reaches the phone\./);
    assert.match(text(renderer.root.findByProps({ className: 'decision-warning' })), /Warning: Built in part\./);
    assert.ok(buttons(renderer).every(node => node.props['aria-label'] || text(node)), 'every button has a name');
    assert.ok(buttons(renderer).filter(node => node.props['aria-pressed'] !== undefined).every(node => !node.props['aria-pressed']), 'nothing arrives ticked');

    await press('Close task');
    assert.equal(where(renderer), 'Already built · 2 of 4');
    assert.doesNotMatch(text(renderer.root), /Suggested/);
    await key('2', { repeat: true });
    await key('2', { metaKey: true });
    assert.equal(where(renderer), 'Already built · 2 of 4', 'held and modified keys mark nothing');
    await key('s');
    assert.equal(where(renderer), 'Already built · 3 of 4');
    await key('u');
    assert.equal(where(renderer), 'Already built · 2 of 4');
    assert.equal(store.record(set.id).state.marks['built/fade'], undefined);

    await key('l');
    assert.equal(latest.screen, 'list');
    assert.ok(!buttons(renderer).some(node => /all/i.test(text(node))), 'there is no choose-all');
    await press('Back to card');
    await key('Escape');
    assert.equal(latest.hidden, true);
    assert.match(text(renderer.root), /Scroll-edge fade · 2 of 4/);
    const reopened = new DecisionStore('alice', bridge, storage);
    assert.deepEqual(reopened.record(set.id).state.marks, { 'built/push': 'close' });
    assert.deepEqual(new DecisionStore('bob', bridge, storage).record(set.id).state.marks, {});
    assert.equal(decisionAction(set, reopened.record(set.id).state), 'Resume');

    await press('Back to card');
    for (const value of ['2', '2', '2']) await key(value);
    assert.equal(where(renderer), 'Questions · 1 of 1', 'a finished group continues into the next');
    await key('s');
    assert.equal(latest.screen, 'review');
    button(renderer, 'Apply 4 changes');
    assert.match(text(renderer.root), /Comment: Closed after checking\./, 'what will be posted is shown first');
    await press('Add report to message');
    assert.match(reports[0]!, /Close task \(4\)[\s\S]*Skipped \(1\): Ship it\?[\s\S]*No task was closed\./);
    assert.deepEqual(calls, [], 'nothing reaches the task service before Apply');
  } finally { await act(async () => renderer?.unmount()); }
});

test('Apply records successes, keeps failures for retry, never completes twice and can be undone', async () => {
  const { bridge, tasks, calls, comments, failures, completions } = computer(), storage = memory();
  const store = new DecisionStore('alice', bridge, storage);
  for (const item of ['push', 'fade', 'weekly', 'done']) store.mark(set.id, `built/${item}`, 'close');
  failures.add(`taskCommentCreate:${push}`);
  failures.add(`taskComplete:${fade}`);
  assert.equal(calls.length, 0);

  await Promise.all([store.apply(set), store.apply(set)]);
  let record = store.record(set.id);
  assert.deepEqual(record.state.applied, ['built/done']);
  assert.equal(record.errors['built/push'], 'Not closed: Tasks request failed (503).');
  assert.equal(record.errors['built/fade'], 'Not closed: Tasks request failed (503).');
  assert.match(record.errors['built/weekly']!, /repeats/);
  assert.equal(tasks[push].status, 'pending', 'a task is not closed without its comment');
  assert.deepEqual(completions(), [`${fade}:completed`], 'repeating and finished tasks are never completed');
  assert.equal(pendingChanges(set, record.state).length, 3);
  assert.equal(store.mark(set.id, 'built/done', 'keep'), false, 'an applied item cannot be re-marked');

  // The comment is saved but completing fails, then the app restarts before the retry.
  failures.add(`taskComplete:${push}`);
  await store.apply(set);
  const restarted = new DecisionStore('alice', bridge, storage);
  await restarted.apply(set);
  record = restarted.record(set.id);
  assert.deepEqual(record.state.applied, ['built/done', 'built/fade', 'built/push']);
  assert.deepEqual(comments.map(comment => comment.content), ['Closed after checking.'], 'a retry does not post the reason again');
  assert.equal(calls.filter(([method]) => method === 'taskCommentCreate').length, 2, 'once refused, once saved');
  assert.deepEqual(completions(), [`${fade}:completed`, `${push}:completed`, `${fade}:completed`, `${push}:completed`]);
  assert.deepEqual(Object.keys(record.errors), ['built/weekly']);
  assert.deepEqual(record.undoable, ['built/fade', 'built/push'], 'every task closed from here can be reopened');

  await restarted.apply(set);
  assert.equal(completions().length, 4);
  failures.add(`taskComplete:${push}`);
  await restarted.reopen(set);
  assert.match(restarted.record(set.id).errors['built/push']!, /^Not reopened/);
  assert.deepEqual(restarted.record(set.id).undoable, ['built/push']);
  assert.equal(tasks[fade].status, 'in_progress', 'a reopened task gets its old status back');
  await restarted.reopen(set);
  assert.equal(tasks[push].status, 'pending');
  assert.equal(tasks[done].status, 'completed', 'a task finished elsewhere is left alone');
  assert.deepEqual(restarted.record(set.id).state.applied, ['built/done']);
  assert.deepEqual(restarted.record(set.id).undoable, []);
});

test('Send closes every named task first, and sends nothing while one is still failing', async () => {
  const { bridge, tasks, failures, completions } = computer(), storage = memory();
  const store = new DecisionStore('alice', bridge, storage);
  const reports: string[] = [];
  const deliver = async (report: string) => { reports.push(report); };
  assert.equal(await store.send(set, deliver), false, 'nothing answered, nothing sent');

  store.mark(set.id, 'built/push', 'close');
  store.mark(set.id, 'built/fade', 'close');
  store.mark(set.id, 'ask/ship', 'yes');
  failures.add(`taskComplete:${fade}`);
  assert.deepEqual(await Promise.all([store.send(set, deliver), store.send(set, deliver)]), [false, false]);
  assert.deepEqual(reports, []);
  assert.deepEqual(completions(), [`${push}:completed`, `${fade}:completed`], 'a second press does nothing');
  assert.equal(store.record(set.id).errors['built/fade'], 'Not closed: Tasks request failed (503).');
  assert.equal(store.record(set.id).sent, false);

  assert.equal(await store.send(set, async () => { throw Error('The connection changed.'); }), false);
  assert.equal(tasks[fade].status, 'completed');
  assert.equal(store.record(set.id).unsent, 'Your answers were not sent. The connection changed.');
  assert.equal(store.record(set.id).sent, false);

  assert.equal(await store.send(set, deliver), true);
  assert.equal(completions().length, 3, 'closed tasks are not closed again');
  assert.equal(reports.length, 1);
  assert.match(reports[0]!, /Close task \(2\)[\s\S]*Yes \(1\): Ship it\?[\s\S]*2 tasks were closed from the app\./);
  const restarted = new DecisionStore('alice', bridge, storage);
  assert.equal(restarted.record(set.id).sent, true);
  assert.equal(restarted.record(set.id).unsent, undefined);
  await restarted.reopen(set);
  assert.deepEqual([tasks[push].status, tasks[fade].status], ['pending', 'in_progress']);
  assert.equal(restarted.record(set.id).sent, true);
});

test('nothing is sent once the account is gone', async () => {
  const { bridge } = computer();
  const store = new DecisionStore('alice', bridge, memory());
  store.mark(set.id, 'built/push', 'close');
  const reports: string[] = [];
  const sending = store.send(set, async report => { reports.push(report); });
  store.dispose();
  assert.equal(await sending, false);
  assert.deepEqual(reports, []);
});

test('Apply stops at the next task once its account is gone', async () => {
  const { bridge, completions } = computer();
  const store = new DecisionStore('alice', bridge, memory());
  store.mark(set.id, 'built/push', 'close');
  store.mark(set.id, 'built/fade', 'close');
  const applying = store.apply(set);
  store.dispose();
  await applying;
  assert.deepEqual(completions(), []);
  assert.deepEqual(store.record(set.id).state.applied, []);
});
