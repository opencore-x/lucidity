import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { DecisionSetSchema, decisionEntries, pendingChanges, type WorkspaceRun } from '@lucidity/shared';
import { conversationView, mergeRun, type ConversationRun } from './conversation.js';
import { asksAboutQuestion, conversationDecisions, decisionAction, openDeck, type Deck } from './decisionDeck.js';
import { DecisionStore } from './decisionStore.js';
import type { DesktopBridge } from './protocol.js';
import { DecisionDock } from '../renderer/DecisionDock';
import { DecisionSummary } from '../renderer/DecisionSummary';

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
const named = (renderer: ReactTestRenderer, name: string) => buttons(renderer).some(node => (node.props['aria-label'] ?? text(node)) === name);
const heading = (renderer: ReactTestRenderer) => text(renderer.root.findByType('h3'));
const where = (renderer: ReactTestRenderer) => text(renderer.root.findByProps({ className: 'decision-button decision-position' }));
const prominent = (renderer: ReactTestRenderer) => buttons(renderer).filter(node => node.props.className.includes('is-prominent')).map(text);
const press = async (renderer: ReactTestRenderer, name: string) => act(async () => { button(renderer, name).props.onClick(); });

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

test('one numbered run: choices advance by button or key, the answers card lists them and nothing is written', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const { bridge, calls } = computer(), storage = memory();
  const store = new DecisionStore('alice', bridge, storage);
  let latest: Deck | undefined, sends = 0, renderer!: ReactTestRenderer;
  function Harness() {
    const [deck, setDeck] = useState<Deck | undefined>(() => openDeck(set, store.record(set.id).state, false));
    latest = deck;
    return deck ? createElement(DecisionDock, { set, deck, store, active: true, blocked: false, onDeck: setDeck,
      onClose: () => setDeck(undefined), onDismiss: () => setDeck(undefined), onSend: () => { sends++; } }) : null;
  }
  const key = async (value: string, extra: Record<string, unknown> = {}) => act(async () => {
    renderer.root.findByType('section').props.onKeyDown({ key: value, preventDefault() {}, stopPropagation() {}, ...extra });
  });
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    assert.equal(where(renderer), '1 of 5');
    assert.equal(heading(renderer), '#272 Push alerts from the computer');
    assert.doesNotMatch(text(renderer.root), /Suggested|Already built|Marked|Undo/);
    assert.match(text(renderer.root.findByProps({ className: 'decision-warning' })), /Warning: Built in part\./);
    assert.ok(!named(renderer, 'Previous question'), 'there is nothing before the first');
    assert.ok(named(renderer, 'Details'));
    assert.deepEqual(prominent(renderer), ['Close task'], 'the suggestion stands out while unanswered');
    assert.ok(buttons(renderer).every(node => node.props.className.includes('decision-button')), 'one button treatment');
    assert.ok(buttons(renderer).filter(node => node.props['aria-pressed'] !== undefined).every(node => !node.props['aria-pressed']), 'nothing arrives marked');

    await press(renderer, 'Keep');
    assert.equal(where(renderer), '2 of 5');
    await key('2', { repeat: true });
    await key('2', { metaKey: true });
    await key('u');
    await key('l');
    assert.equal(where(renderer), '2 of 5', 'held, modified and retired keys do nothing');
    await key('s');
    assert.equal(where(renderer), '3 of 5');

    await press(renderer, 'Previous question');
    await press(renderer, 'Previous question');
    assert.deepEqual(prominent(renderer), ['Keep'], 'an answered item shows the choice, not the suggestion');
    assert.equal(button(renderer, 'Keep').props['aria-pressed'], true);
    await key('2');
    assert.equal(where(renderer), '3 of 5', 'changing an answer returns to what is still open');

    await press(renderer, '3 of 5');
    assert.equal(heading(renderer), 'Your answers');
    const rows = () => buttons(renderer).filter(node => node.props.className === 'decision-row');
    assert.deepEqual(rows().map(text), ['#272 Push alerts from the computerClose task', 'Scroll-edge fadeSkipped',
      'Weekly reviewNot answered', 'Already finishedNot answered', 'Ship it?Not answered']);
    assert.equal(renderer.root.findAll(node => String(node.props.className).includes('is-closing')).length, 1);
    assert.ok(!buttons(renderer).some(node => /\ball\b/i.test(text(node))), 'there is no choose-all');
    await press(renderer, 'Send and close 1 task');
    assert.equal(sends, 1);

    await act(async () => { rows()[4]!.props.onClick(); });
    assert.equal(where(renderer), '5 of 5');
    await press(renderer, 'Details');
    assert.match(text(renderer.root), /Longer text\./);
    await key('Escape');
    assert.equal(where(renderer), '5 of 5', 'Escape leaves the details first');
    await press(renderer, 'Yes');
    assert.equal(where(renderer), '3 of 5');
    await key('2');
    await key('2');
    assert.equal(heading(renderer), 'Your answers', 'with none left the answers show');
    button(renderer, 'Send and close 3 tasks');
    await key('Escape');
    assert.equal(latest, undefined, 'closing removes the card completely');

    assert.equal(new DecisionStore('alice', bridge, storage).record(set.id).state.marks['built/push'], 'close');
    assert.deepEqual(new DecisionStore('bob', bridge, storage).record(set.id).state.marks, {});
    assert.deepEqual(calls.filter(([method]) => method !== 'taskGet' && method !== 'taskComments'), [], 'nothing changes before Send');
  } finally { await act(async () => renderer?.unmount()); }
});

test('Send is unavailable with nothing answered or a composer that cannot send', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const store = new DecisionStore('alice', computer().bridge, memory());
  const dock = (blocked: boolean) => createElement(DecisionDock, { set, deck: { setId: set.id, index: 0, screen: 'answers' as const }, store,
    active: true, blocked, onDeck() {}, onClose() {}, onDismiss() {}, onSend() {} });
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(dock(false)); });
    assert.equal(button(renderer, 'Send answers').props.disabled, true);
    await act(async () => { store.mark(set.id, 'ask/ship', 'yes'); });
    assert.equal(button(renderer, 'Send answers').props.disabled, false);
    await act(async () => { renderer.update(dock(true)); });
    assert.equal(button(renderer, 'Send answers').props.disabled, true);
    assert.match(text(renderer.root), /Your answers are kept\./);
  } finally { await act(async () => renderer?.unmount()); }
});

test('asking shows a quote, a sent message leaves one way back, and three choices keep Skip apart', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const store = new DecisionStore('alice', computer().bridge, memory());
  const props = { set, store, active: true, blocked: false, onDeck() {}, onClose() {}, onDismiss() {}, onSend() {} };
  const deck: Deck = { setId: set.id, index: 1, screen: 'question' };
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(DecisionDock, { ...props, deck, asking: decisionEntries(set)[1] })); });
    assert.equal(text(renderer.root), 'Asking aboutScroll-edge fade');
    assert.equal(buttons(renderer).length, 1);
    await act(async () => { renderer.update(createElement(DecisionDock, { ...props, deck: { ...deck, tucked: true } })); });
    assert.deepEqual(buttons(renderer).map(node => node.props['aria-label'] ?? text(node)), ['Back to question 2 of 5', 'Close questions']);

    const three = DecisionSetSchema.parse({ id: set.id, title: 'Release', groups: [{ id: 'when', title: 'When', items: [{ id: 'ship', title: 'When?' }],
      choices: [{ id: 'now', label: 'Now' }, { id: 'later', label: 'Later' }, { id: 'never', label: 'Never' }] }] });
    await act(async () => { renderer.update(createElement(DecisionDock, { ...props, set: three, deck: { ...deck, index: 0 } })); });
    assert.deepEqual(renderer.root.findByProps({ role: 'group' }).findAllByType('button').map(text), ['Now', 'Later', 'Never', 'Skip']);
    assert.ok(!named(renderer, 'Details'), 'nothing more to read, no button');
  } finally { await act(async () => renderer?.unmount()); }
  assert.deepEqual(['why?', '  ', '!ls', ' /clear'].map(asksAboutQuestion), [true, false, false, false]);
});

test('the reply block names the next step and can reopen what Send closed', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const { bridge, tasks, failures } = computer();
  const store = new DecisionStore('alice', bridge, memory());
  let renderer!: ReactTestRenderer;
  const say = () => text(renderer.root);
  try {
    await act(async () => { renderer = create(createElement(DecisionSummary, { set, store, onOpen() {} })); });
    assert.equal(say(), '5 questions for youNothing changes until you send your answers.Answer');
    await act(async () => { store.mark(set.id, 'built/push', 'close'); store.mark(set.id, 'built/fade', 'close'); });
    button(renderer, 'Continue: Task cleanup');
    await act(async () => { await store.send(set, async () => {}); });
    assert.equal(say(), '5 questions for youAnswers sent. 2 tasks closed.See answersReopen 2 tasks');
    failures.add(`taskComplete:${fade}`);
    await press(renderer, 'Reopen 2 tasks');
    assert.match(say(), /Answers sent\. 1 task closed\.See answersReopen 1 taskScroll-edge fade: Not reopened: Tasks request failed \(503\)\./);
    await press(renderer, 'Reopen 1 task');
    assert.equal(say(), '5 questions for youAnswers sent.See answers');
    assert.deepEqual([tasks[push].status, tasks[fade].status], ['pending', 'in_progress']);
    const record = store.record(set.id);
    assert.equal(decisionAction(set, record.state, record.sent), 'See answers');
    assert.equal(openDeck(set, record.state, record.sent).screen, 'answers');
  } finally { await act(async () => renderer?.unmount()); }
});

test('Send records successes, keeps failures for retry, never completes twice and can be reopened', async () => {
  const { bridge, tasks, calls, comments, failures, completions } = computer(), storage = memory();
  const store = new DecisionStore('alice', bridge, storage);
  for (const item of ['push', 'fade', 'weekly', 'done']) store.mark(set.id, `built/${item}`, 'close');
  failures.add(`taskCommentCreate:${push}`);
  failures.add(`taskComplete:${fade}`);
  assert.equal(calls.length, 0);
  const deliver = async () => { assert.fail('nothing is sent while a task is still open'); };

  await Promise.all([store.send(set, deliver), store.send(set, deliver)]);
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
  await store.send(set, deliver);
  const restarted = new DecisionStore('alice', bridge, storage);
  await restarted.send(set, deliver);
  record = restarted.record(set.id);
  assert.deepEqual(record.state.applied, ['built/done', 'built/fade', 'built/push']);
  assert.deepEqual(comments.map(comment => comment.content), ['Closed after checking.'], 'a retry does not post the reason again');
  assert.equal(calls.filter(([method]) => method === 'taskCommentCreate').length, 2, 'once refused, once saved');
  assert.deepEqual(completions(), [`${fade}:completed`, `${push}:completed`, `${fade}:completed`, `${push}:completed`]);
  assert.deepEqual(Object.keys(record.errors), ['built/weekly']);
  assert.deepEqual(record.undoable, ['built/fade', 'built/push'], 'every task closed from here can be reopened');

  await restarted.send(set, deliver);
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
  assert.equal(restarted.record(set.id).changed, false, 'nothing to send until an answer changes');
  assert.equal(restarted.record(set.id).unsent, undefined);
  await restarted.reopen(set);
  assert.deepEqual([tasks[push].status, tasks[fade].status], ['pending', 'in_progress']);
  assert.equal(restarted.record(set.id).sent, true);
  restarted.mark(set.id, 'ask/ship', 'no');
  assert.equal(restarted.record(set.id).changed, true);
});

test('Send stops at the next task, and sends nothing, once its account is gone', async () => {
  const { bridge, completions } = computer();
  const store = new DecisionStore('alice', bridge, memory());
  store.mark(set.id, 'built/push', 'close');
  store.mark(set.id, 'built/fade', 'close');
  const reports: string[] = [];
  const sending = store.send(set, async report => { reports.push(report); });
  store.dispose();
  assert.equal(await sending, false);
  assert.deepEqual(reports, []);
  assert.deepEqual(completions(), []);
  assert.deepEqual(store.record(set.id).state.applied, []);
});
