import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBriefingPrompt,
  buildAttentionBoardPrompt,
  splitBriefingOutput,
  parseBoards,
  BOARD_DELIMITER,
} from './briefing.js';
import type { Task, User } from '@lucidity/shared';

// Run via the package `test` script with TZ=UTC so Date getters are deterministic.
const NOW = new Date('2026-05-31T08:30:00'); // morning, "Sun, May 31" in UTC
const PERSONA = 'TEST PERSONA';
const USER: Pick<User, 'name' | 'email'> = { name: 'Ada', email: 'ada@example.com' };

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: 'id',
    userId: 'user',
    projectId: null,
    milestoneId: null,
    parentTaskId: null,
    title: 'Untitled',
    description: null,
    status: 'pending',
    priority: 500,
    position: null,
    taskNumber: null,
    completedAt: null,
    dueDate: null,
    reminderAt: null,
    recurringFrequency: null,
    reviewedAt: null,
    activeTimerStartedAt: null,
    totalElapsedSeconds: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as Task;
}

// Independent date label (cross-checks briefing.ts's own arrays).
function dayLabel(d: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

const OVERDUE_DUE = new Date('2026-05-29T10:00:00');
const HIGH_DUE = new Date('2026-05-31T09:00:00');
const NORMAL_DUE = new Date('2026-05-31T15:00:00');

test('assembles a morning briefing with overdue / due-today / priority labels', () => {
  const tasks = [
    makeTask({ title: 'File taxes', dueDate: OVERDUE_DUE, priority: 500 }),
    makeTask({ title: 'Call dentist', dueDate: HIGH_DUE, priority: 100 }),
    makeTask({ title: 'Water plants', dueDate: NORMAL_DUE, priority: 800 }),
  ];

  const { systemPrompt, userPrompt } = buildBriefingPrompt({ user: USER, tasks, persona: PERSONA, now: NOW });

  const expectedUser = [
    'Good morning, Ada.',
    '',
    `Today is ${dayLabel(NOW)}.`,
    '',
    '3 tasks due today or overdue, most urgent first:',
    '',
    `- File taxes — overdue (was due ${dayLabel(OVERDUE_DUE)})`,
    '- Call dentist — due today, high priority',
    '- Water plants — due today',
    '',
    'Write the briefing: a short greeting, then call out what to focus on first and why. Two or three sentences, plus the top one or two tasks if it helps. No headings.',
  ].join('\n');

  const expectedSystem = [
    PERSONA,
    '---',
    'You are writing a daily briefing for Ada. It will be delivered as a short',
    'notification/message. Be concise and specific. Use only the facts in the user',
    'message — never invent tasks, counts, or dates. Plain text, no markdown headings.',
  ].join('\n');

  assert.equal(userPrompt, expectedUser);
  assert.equal(systemPrompt, expectedSystem);

  // Trimmed / clean: no leaked placeholders, no runaway blank lines.
  assert.ok(!userPrompt.includes('undefined'));
  assert.ok(!userPrompt.includes('null'));
  assert.ok(!userPrompt.includes('\n\n\n'));
});

test('is pure: same input yields byte-identical output', () => {
  const input = {
    user: USER,
    tasks: [makeTask({ title: 'File taxes', dueDate: OVERDUE_DUE })],
    persona: PERSONA,
    now: NOW,
  };
  const a = buildBriefingPrompt(input);
  const b = buildBriefingPrompt(input);
  assert.equal(a.userPrompt, b.userPrompt);
  assert.equal(a.systemPrompt, b.systemPrompt);
});

test('handles an empty day', () => {
  const { userPrompt } = buildBriefingPrompt({ user: USER, tasks: [], persona: PERSONA, now: NOW });
  const expected = [
    'Good morning, Ada.',
    '',
    `Today is ${dayLabel(NOW)}.`,
    '',
    'Nothing is due today and nothing is overdue.',
    '',
    'Write a brief, warm note acknowledging the clear plate. One or two sentences.',
  ].join('\n');
  assert.equal(userPrompt, expected);
});

test('uses singular noun for one task and weaves in the memory seam', () => {
  const { userPrompt } = buildBriefingPrompt({
    user: USER,
    tasks: [makeTask({ title: 'Call dentist', dueDate: HIGH_DUE, priority: 100 })],
    persona: PERSONA,
    now: NOW,
    memory: 'Prefers deep work before noon.',
  });
  assert.ok(userPrompt.includes('1 task due today or overdue, most urgent first:'));
  assert.ok(userPrompt.includes('What you remember about them:\nPrefers deep work before noon.'));
});

test('weaves in the notes seam', () => {
  const { userPrompt } = buildBriefingPrompt({
    user: USER,
    tasks: [],
    persona: PERSONA,
    now: NOW,
    notes: '- Project ideas (ideas.md)\n- Trip plan (trip.md)',
  });
  assert.ok(
    userPrompt.includes('Recent notes from their vault:\n- Project ideas (ideas.md)\n- Trip plan (trip.md)'),
  );
});

// ---- Attention board split (#320) ------------------------------------------
// The briefing and the phone's board come out of one turn separated by a delimiter. The
// briefing is load-bearing and must survive the board half being absent or malformed.

test('splitBriefingOutput separates the briefing from the boards', () => {
  const { briefing, boards } = splitBriefingOutput(
    `Morning, Ankit. Two things are overdue.\n\n${BOARD_DELIMITER}\n[SHIPPING] Two overdue. Start with the deploy.`,
  );
  assert.equal(briefing, 'Morning, Ankit. Two things are overdue.');
  assert.deepEqual(boards, [
    { label: 'SHIPPING', text: 'Two overdue. Start with the deploy.' },
  ]);
});

test('no delimiter means no boards, and the briefing is still whole', () => {
  const { briefing, boards } = splitBriefingOutput('Morning, Ankit. Nothing is due.');
  assert.equal(briefing, 'Morning, Ankit. Nothing is due.');
  assert.deepEqual(boards, []);
});

test('a delimiter with nothing after it yields no boards', () => {
  const { briefing, boards } = splitBriefingOutput(`The briefing.\n\n${BOARD_DELIMITER}\n   \n`);
  assert.equal(briefing, 'The briefing.');
  assert.deepEqual(boards, []);
});

test('parseBoards splits on --- and reads labels', () => {
  const boards = parseBoards(
    '[SHIPPING] The deploy is red.\n---\n[MONEY] Card bill is due today.',
  );
  assert.deepEqual(boards, [
    { label: 'SHIPPING', text: 'The deploy is red.' },
    { label: 'MONEY', text: 'Card bill is due today.' },
  ]);
});

// The instruction asks for a label, but a board without one is still a usable board —
// nothing in parsing should turn readable text into no card at all.
test('parseBoards keeps an unlabelled board', () => {
  assert.deepEqual(parseBoards('Just the sentence.'), [{ text: 'Just the sentence.' }]);
});

test('parseBoards drops a label with no body', () => {
  assert.deepEqual(parseBoards('[WORK]\n---\n[MONEY] Pay the card.'), [
    { label: 'MONEY', text: 'Pay the card.' },
  ]);
});

// MAX_BOARDS is a hard ceiling — "one to three" is guidance the model can ignore, and the
// Deck shouldn't grow without bound because it did.
test('parseBoards caps at three boards', () => {
  const many = ['[A] one', '[B] two', '[C] three', '[D] four'].join('\n---\n');
  assert.equal(parseBoards(many).length, 3);
});

test('card actions keep only ids from the tasks used to compose the board', () => {
  const tasks = [{ id: 'task-1' }];
  assert.deepEqual(parseBoards('[WORK]\n[TASK: task-1]\nShip the update.', tasks), [
    { label: 'WORK', text: 'Ship the update.', taskId: 'task-1' },
  ]);
  assert.deepEqual(parseBoards('[WORK]\n[TASK: invented]\nShip the update.', tasks), [
    { label: 'WORK', text: 'Ship the update.' },
  ]);
  assert.deepEqual(parseBoards('[TASK: task-1]\nShip the update.', tasks), [
    { text: 'Ship the update.', taskId: 'task-1' },
  ]);
  assert.deepEqual(parseBoards('[WORK]\n[TASK: task-1]', tasks), []);
});

test('a briefing keeps task metadata on the board and out of the delivered text', () => {
  const result = splitBriefingOutput(
    `Start with the update.\n${BOARD_DELIMITER}\n[WORK]\n[TASK: task-1]\nShip the update.`,
    [{ id: 'task-1' }],
  );
  assert.equal(result.briefing, 'Start with the update.');
  assert.equal(result.boards[0]?.taskId, 'task-1');
  assert.equal(result.boards[0]?.text, 'Ship the update.');
});

test('both board prompts supply exact targets, including undated flagged tasks', () => {
  const input = {
    user: USER,
    tasks: [makeTask({ id: 'due-1', title: 'Pay the bill' })],
    flagged: [makeTask({ id: 'flagged-1', title: 'Ship the update' })],
    persona: PERSONA,
    now: NOW,
  };
  for (const prompt of [buildBriefingPrompt({ ...input, withBoard: true }), buildAttentionBoardPrompt(input)]) {
    assert.match(prompt.userPrompt, /\[TASK: due-1\] Pay the bill/);
    assert.match(prompt.userPrompt, /\[TASK: flagged-1\] Ship the update/);
    assert.match(prompt.userPrompt, /at most 24 words/);
  }
});

// ---- Flagged-important tasks (#320) ----------------------------------------
// /api/tasks/today filters to root tasks, so a subtask you flagged as important was
// invisible to the board it was created to appear on. These lock in the separate channel.

test('flagged tasks appear under their own heading', () => {
  const prompt = buildBriefingPrompt({
    user: USER,
    tasks: [],
    flagged: [makeTask({ id: 'f1', title: 'Verify the Deck on device', priority: 120 })],
    persona: PERSONA,
    now: NOW,
  });
  assert.match(prompt.userPrompt, /Flagged as important/);
  assert.match(prompt.userPrompt, /Verify the Deck on device/);
});

// A task that's both due today and flagged is one problem, not two.
test('a flagged task already listed as due today is not repeated', () => {
  const due = makeTask({ id: 'same', title: 'Pay the card', priority: 100 });
  const prompt = buildBriefingPrompt({
    user: USER,
    tasks: [due],
    flagged: [due],
    persona: PERSONA,
    now: NOW,
  });
  assert.equal(prompt.userPrompt.match(/Pay the card/g)?.length, 1);
  assert.doesNotMatch(prompt.userPrompt, /Flagged as important/);
});

// Nothing due but something flagged is NOT a clear plate — the old wording would have
// congratulated you on an empty day while an urgent task sat in the list.
test('flagged work means the day is not called clear', () => {
  const prompt = buildBriefingPrompt({
    user: USER,
    tasks: [],
    flagged: [makeTask({ id: 'f1', title: 'Ship it', priority: 100 })],
    persona: PERSONA,
    now: NOW,
  });
  assert.doesNotMatch(prompt.userPrompt, /clear plate/);
});
