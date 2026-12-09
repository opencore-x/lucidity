import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECISION_SKIP, DecisionSetSchema, aboutDecision, answeredCount, clearDecision, decisionAnswer, decisionEntries, decisionPlaceholder, decisionKey, decisionReport,
  decisionSendLabel, decisionSetFromToolResult, emptyDecisionState, groupProgress, markDecision, nextOpenEntry, nextUndecided, pendingChanges, undoDecision, withDecisions,
} from './decisions.js';

const taskId = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
const set = DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000aa',
  title: 'Task cleanup',
  groups: [{
    id: 'built', title: 'Already built',
    choices: [{ id: 'keep', label: 'Keep' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
    items: [1, 2, 3].map(n => ({ id: `t${n}`, title: `Task ${n}`, taskId: taskId(n), suggested: 'close', ...(n === 1 ? { comment: 'Shipped.' } : {}) })),
  }],
});
const key = (n: number) => decisionKey('built', `t${n}`);

test('a set must be answerable: known suggestions, task ids for completing, no skip choice', () => {
  const broken = (change: (draft: any) => void) => {
    const draft = structuredClone(set) as any;
    change(draft);
    return DecisionSetSchema.safeParse(draft).success;
  };
  assert.equal(broken(() => {}), true);
  assert.equal(broken(draft => { draft.groups[0].items[0].suggested = 'delete'; }), false);
  assert.equal(broken(draft => { delete draft.groups[0].items[0].taskId; }), false);
  assert.equal(broken(draft => { draft.groups[0].choices[0].id = DECISION_SKIP; }), false);
  assert.equal(broken(draft => { draft.groups[0].items[1].id = 't1'; }), false);
  assert.equal(broken(draft => { draft.groups[0].items = Array.from({ length: 101 }, (_, n) => ({ id: `x${n}`, title: 'x', taskId: taskId(1) })); }), false);
});

test('a tool result carries the set in either shape and anything else is ignored', () => {
  const receipt = { type: 'lucidity.decisions', set };
  assert.equal(decisionSetFromToolResult(JSON.stringify(receipt))?.id, set.id);
  assert.equal(decisionSetFromToolResult([{ type: 'text', text: JSON.stringify(receipt) }])?.id, set.id);
  assert.equal(decisionSetFromToolResult(receipt)?.id, set.id);
  assert.equal(decisionSetFromToolResult('not json'), undefined);
  assert.equal(decisionSetFromToolResult({ type: 'lucidity.attachment' }), undefined);
  assert.equal(withDecisions(withDecisions([], set), set).length, 1);
});

test('nothing is marked until the person marks it, and nothing changes until apply', () => {
  const group = set.groups[0]!;
  let state = emptyDecisionState();
  assert.deepEqual(groupProgress(group, state), { total: 3, marked: 0, skipped: 0, applied: 0, left: 3, byChoice: { keep: 0, close: 0 } });
  assert.deepEqual(pendingChanges(set, state), [], 'a suggestion is not a choice');

  state = markDecision(state, key(1), 'close');
  state = markDecision(state, key(2), DECISION_SKIP);
  assert.equal(nextUndecided(group, state, 0), 2);
  state = markDecision(state, key(3), 'keep');
  assert.equal(nextUndecided(group, state, 0), undefined, 'skipped items wait for the end');
  assert.deepEqual(groupProgress(group, state), { total: 3, marked: 2, skipped: 1, applied: 0, left: 0, byChoice: { keep: 1, close: 1 } });
  assert.deepEqual(pendingChanges(set, state), [{ key: key(1), taskId: taskId(1), title: 'Task 1', effect: 'complete_task', comment: 'Shipped.' }]);
});

test('undo takes back the latest mark, and applied items stay as they are', () => {
  let state = markDecision(markDecision(emptyDecisionState(), key(1), 'close'), key(2), 'close');
  const undone = undoDecision(state, 'built');
  assert.equal(undone.key, key(2));
  assert.deepEqual(Object.keys(undone.state.marks), [key(1)]);

  state = { ...state, applied: [key(2)] };
  assert.equal(undoDecision(state, 'built').key, key(1));
  assert.equal(markDecision(state, key(2), 'keep'), state);
  assert.equal(clearDecision(state, key(2)), state);
  assert.deepEqual(pendingChanges(set, state).map(change => change.key), [key(1)]);
});

test('the report names what was chosen and says whether anything was applied', () => {
  const state = markDecision(markDecision(emptyDecisionState(), key(1), 'close'), key(2), DECISION_SKIP);
  assert.equal(decisionReport(set, state), 'Decisions for “Task cleanup”:\nAlready built:\n- Close task (1): Task 1\n- Skipped (1): Task 2\nNo task was closed.');
  assert.match(decisionReport(set, { ...state, applied: [key(1)] }), /1 task was closed from the app\.$/);
});

test('a typed question names its card, while commands, reports and empty drafts go as written', () => {
  assert.equal(decisionPlaceholder('#272 Push alerts from the computer'), 'Ask about #272…');
  assert.equal(decisionPlaceholder('Scroll-edge fade'), 'Ask about Scroll-edge fade…');
  assert.equal(decisionPlaceholder('A title that is much too long to sit inside a placeholder'), 'Ask about A title that is much too long to sit…');
  assert.equal(aboutDecision('Task 1', 'Why?'), 'About “Task 1”:\nWhy?');
  for (const text of ['', '  ', '/compact', ' !ls', 'About “Task 1”:\nWhy?', 'Decisions for “Cleanup”:'])
    assert.equal(aboutDecision('Task 1', text), text);
});

test('every group is one run of questions that ends in a Send naming what it closes', () => {
  const two = DecisionSetSchema.parse({ ...set, groups: [...set.groups,
    { id: 'ask', title: 'Yes or no', choices: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }], items: [{ id: 'q1', title: 'Ship it?' }] }] });
  const entries = decisionEntries(two);
  assert.deepEqual(entries.map(entry => entry.key), [key(1), key(2), key(3), 'ask/q1']);

  let state = emptyDecisionState();
  assert.equal(answeredCount(two, state), 0);
  assert.equal(decisionAnswer(entries[0]!, state), undefined);
  assert.equal(decisionSendLabel(two, state), 'Send answers');

  state = markDecision(markDecision(state, key(1), 'close'), 'ask/q1', 'yes');
  assert.equal(nextOpenEntry(entries, state, 3), 1, 'it wraps to what is still open');
  assert.deepEqual(decisionAnswer(entries[0]!, state), { choiceId: 'close', label: 'Close task', closes: true });
  assert.deepEqual(decisionAnswer(entries[3]!, state), { choiceId: 'yes', label: 'Yes', closes: false });
  assert.equal(decisionSendLabel(two, state), 'Send and close 1 task');
  assert.equal(decisionSendLabel(two, markDecision(state, key(2), 'close')), 'Send and close 2 tasks');

  state = { ...state, applied: [key(1)] };
  assert.equal(decisionAnswer(entries[0]!, state)?.closes, false, 'a closed task is not closed again');
  assert.equal(decisionSendLabel(two, state), 'Send answers');
  assert.equal(nextOpenEntry(entries, markDecision(markDecision(state, key(2), DECISION_SKIP), key(3), 'keep')), undefined);
});

