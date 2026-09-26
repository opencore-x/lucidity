import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCommandEvents, summarizeCommandEvents, type CommandEvent } from './commandEventFormat.js';

const base = { mode: 'fast', did: null, reply: null, ms: null, screen: null, detail: null } as const;
const asked: CommandEvent = {
  ...base, id: '01a0dd82-8516-7681-a148-b934057fbb21', heard: 'add a comment', handledBy: 'phone', did: 'comment',
  outcome: 'asked', reply: 'What should the comment say?', createdAt: '2026-09-26T11:22:00.000Z', screen: 'project',
  turnId: '01a0dd82-8515-70c2-9733-ebda4d82ef76', step: 0, rule: 'taskEdit:comment',
  target: { kind: 'task', id: 't1', title: 'Trace test task' },
  context: { sheetTaskId: 't1', sheetTaskTitle: 'Trace test task', screenTitle: 'Inbox' },
};
const answer: CommandEvent = {
  ...base, id: '01a0dd82-a15a-7000-8000-00000000abcd', heard: 'looks good to me', handledBy: 'phone', did: 'comment',
  outcome: 'done', ms: 40, createdAt: '2026-09-26T11:22:07.000Z', turnId: '01a0dd82-a15a-710e-99ab-62f656f12d9d', step: 0,
  replyTo: asked.id, rule: 'answer:comment', target: { kind: 'task', id: 't1', title: 'Trace test task' }, context: {},
};
const jev: CommandEvent = {
  ...base, id: '01a0dd90-0000-7000-8000-000000000001', heard: 'remind me about car wash tomorrow', handledBy: 'jev', did: 'remind',
  outcome: 'done', ms: 1200, createdAt: '2026-09-26T11:30:00.000Z', rule: 'jev', turnId: '01a0dd90-0000-7000-8000-0000000000aa',
  jev: { calls: [{ action: 'edit@0.80', edit: 'remind@0.23' }], attempts: 1, gatherMs: 500, jevMs: 700 },
};

test('rows grouped by sentence, with what was open, the rule, the target and the question answered', () => {
  const text = formatCommandEvents([asked, answer, jev]);
  assert.match(text, /on project "Inbox" with the task "Trace test task" open t1/);
  assert.match(text, /#57fbb21|#7fbb21/);
  assert.match(text, /"looks good to me" · → phone answer:comment did comment · done · 40ms · answers #7fbb21/);
  assert.match(text, /jev action=edit@0\.80 edit=remind@0\.23 \(1 attempt, gather 500ms, jev 700ms\)/);
  assert.equal(text.split('\n').filter((l) => !l.startsWith('  ')).length, 3, 'three sentences');
});

test('a row recorded before turns existed still reads', () => {
  const old: CommandEvent = { ...base, id: '01a0d000-0000-7000-8000-000000000001', heard: 'open projects', handledBy: 'phone', did: 'navigate', outcome: 'done', createdAt: '2026-09-25T17:52:12.679Z', screen: '/' };
  assert.equal(formatCommandEvents([old]), '2026-09-25T17:52:12Z [fast] on /\n  #000001 · "open projects" · → phone did navigate · done');
});

test('the numbers a review starts from', () => {
  assert.equal(summarizeCommandEvents([asked, answer, jev]),
    '3 rows from 3 sentences; phone read 2 of 3 Fast mode rows (67%); Jev median 1200ms, slowest 1200ms; not done: asked 1.');
  assert.equal(summarizeCommandEvents([]), 'No instructions recorded in that period.');
});

test('handoffs share a sentence and distinguish replies from verified completion', () => {
  const source: CommandEvent = { ...jev, did: 'lucid', outcome: 'handed_to_chat' };
  const chat: CommandEvent = {
    ...source, id: '01a0dd90-0000-7000-8000-000000000002', mode: 'chat', handledBy: 'lucid',
    rule: 'handoff:auto:v1', replyTo: source.id, outcome: 'answered', ms: 24000,
    target: { kind: 'agent', id: 'codex' },
  };
  assert.equal(formatCommandEvents([source, chat]).split('\n').filter((line) => !line.startsWith('  ')).length, 1);
  assert.match(formatCommandEvents([source, chat]), /answers #000001.*agent codex/);
  assert.match(summarizeCommandEvents([source, chat]), /handoffs 1 \(1 automatic\), 1 agent replies received \(completion not verified\), median 24000ms from original request/);
  assert.doesNotMatch(summarizeCommandEvents([source, chat]), /not done:.*handed_to_chat/);
  assert.doesNotMatch(summarizeCommandEvents([source, chat]), /every row done/);
});
