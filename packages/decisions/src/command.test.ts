import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyDate, interpretCommand, localDays, referencedDays, replyFor, type CommandInput } from './command.js';
import type { AnswerFor, DecisionClient, DecisionQuestion, DecisionRequest, DecisionResult } from './types.js';

type State = {
  text: string;
  titles: { option: string; title: string }[];
  items: { option: string; kind: string; title?: string; name?: string; added?: string; onScreen: number | null }[];
  projects: { option: string; name: string }[];
  dates: { option: string; words: string }[];
  destinations: { option: string; name: string }[];
  clauses?: string[];
  words?: { option: string; words: string }[];
};
type Pick = string | { choice: string; confidence?: number; probabilities?: Record<string, number> };
type Script = (state: State, questions: Record<string, DecisionQuestion>) => Record<string, Pick | undefined>;

/** Answers by reading the options it was actually given, the way the model has to. */
function jev(script: Script, calls: DecisionRequest<Record<string, DecisionQuestion>>[] = []): DecisionClient {
  return {
    async evaluate<Q extends Record<string, DecisionQuestion>>(r: DecisionRequest<Q>): Promise<DecisionResult<Q>> {
      calls.push(r as DecisionRequest<Record<string, DecisionQuestion>>);
      const picks = script(r.state as unknown as State, r.questions);
      const answers = Object.fromEntries(Object.keys(r.questions).map((key) => {
        const raw = picks[key] ?? 'none';
        const pick = typeof raw === 'string' ? { choice: raw } : raw;
        return [key, { type: 'choice', choice: pick.choice, confidence: pick.confidence ?? 1, probabilities: pick.probabilities ?? { [pick.choice]: 1 } }];
      }));
      return { ok: true, model: 'scripted', elapsedMs: 1, answers: answers as { [K in keyof Q]: AnswerFor<Q[K]> } };
    },
  };
}
const option = <T extends { option: string }>(list: T[], match: (x: T) => boolean) => list.find(match)?.option ?? 'none';

const capturedAt = '2026-09-25T09:00:00Z'; // Friday 14:30 in India
const base: CommandInput = {
  text: '',
  capturedAt,
  timeZone: 'Asia/Kolkata',
  screen: { name: 'today', title: 'Today' },
  destinations: [
    { key: 'projects', label: 'Projects', description: 'All projects' },
    { key: 'search', label: 'Tasks', description: 'The Tasks tab' },
    { key: 'milestones', label: 'Milestones', description: 'Milestones' },
  ],
  tasks: [
    { id: '01a0d7cf-0000-7000-8000-000000000001', title: 'Call the dentist', project: null, done: false, due: 'today', added: 'Monday at 9 AM', completed: null, onScreen: 1, lastUsed: null },
    { id: '01a0d7cf-0000-7000-8000-000000000002', title: 'Order printer ink', project: 'Office', done: false, due: null, added: 'yesterday at 4:10 PM', completed: null, onScreen: 2, lastUsed: null },
  ],
  projects: [
    { id: '01a0d7cf-0000-7000-8000-00000000000a', name: 'Groceries', onScreen: null },
    { id: '01a0d7cf-0000-7000-8000-00000000000b', name: 'Office', onScreen: null },
  ],
  milestones: [],
  allowSplit: true,
};

test('a new task loses its command words, date and placement, and keeps the rest', async () => {
  const text = 'add buy milk tomorrow to the groceries list';
  const plan = await interpretCommand(jev((s) => ({
    action: 'create_task',
    project: option(s.projects, (p) => p.name === 'Groceries'),
    date: s.dates[0]?.option,
    title: option(s.titles, (t) => t.title === 'Buy milk'),
  })), { ...base, text });
  assert.equal(plan.plan.kind, 'create_task');
  if (plan.plan.kind !== 'create_task') return;
  assert.equal(plan.plan.title, 'Buy milk');
  assert.equal(plan.plan.projectName, 'Groceries');
  assert.equal(plan.plan.dueDate, '2026-09-25T18:30:00Z');
  assert.equal(plan.plan.dueDatePrecision, 'date');
  assert.equal(plan.plan.dueLabel, 'tomorrow');
});

test('a title never drops the words for a date or project that is not being applied', async () => {
  const plan = await interpretCommand(jev((s) => ({
    action: 'create_task',
    project: option(s.projects, (p) => p.name === 'Groceries'),
    date: { choice: s.dates[0]!.option, confidence: 0.5 },
    title: option(s.titles, (t) => t.title === 'Buy milk'),
  })), { ...base, text: 'add buy milk tomorrow to groceries' });
  assert.equal(plan.plan.kind === 'create_task' && plan.plan.dueDate, null);
  assert.equal(plan.plan.kind === 'create_task' && plan.plan.title, 'Buy milk tomorrow');

  // A project named only as the topic stays in the title.
  const topic = await interpretCommand(jev(() => ({ action: 'create_task', title: { choice: 'title_0', confidence: 0.1 } })), {
    ...base, text: 'add email the office about parking',
  });
  assert.equal(topic.plan.kind === 'create_task' && topic.plan.title, 'Email the office about parking');
});

test('the raw words stay on offer when a command word is really part of the task', async () => {
  let offered: string[] = [];
  const plan = await interpretCommand(jev((s) => {
    offered = s.titles.map((t) => t.title);
    return { action: 'create_task', title: option(s.titles, (t) => t.title === 'Add up the receipts') };
  }), { ...base, text: 'add up the receipts' });
  assert.ok(offered.includes('Add up the receipts'), offered.join(' | '));
  assert.equal(plan.plan.kind === 'create_task' && plan.plan.title, 'Add up the receipts');
});

test('existing tasks are found by screen position and by when they were added', async () => {
  const first = await interpretCommand(jev((s) => ({
    action: 'complete', item: option(s.items, (i) => i.onScreen === 1),
  })), { ...base, text: 'tick off the first one here' });
  assert.deepEqual(first.plan, { kind: 'complete', task: { id: base.tasks[0]!.id, title: 'Call the dentist' } });

  const yesterday = await interpretCommand(jev((s) => ({
    action: 'open', item: option(s.items, (i) => !!i.added?.startsWith('yesterday')),
  })), { ...base, text: 'open the thing I added yesterday' });
  assert.equal(yesterday.plan.kind === 'open' && yesterday.plan.item.title, 'Order printer ink');
});

test('an unsure target becomes a choice between the likely ones, never a guess', async () => {
  const plan = await interpretCommand(jev(() => ({
    action: 'complete',
    item: { choice: 'task_0', confidence: 0.55, probabilities: { task_0: 0.5, task_1: 0.4, none: 0.1 } },
  })), { ...base, text: 'complete the call' });
  assert.equal(plan.plan.kind, 'clarify');
  if (plan.plan.kind !== 'clarify') return;
  assert.deepEqual(plan.plan.options.map((o) => o.label), ['Call the dentist', 'Order printer ink']);
  assert.equal(plan.plan.options[0]!.step.kind, 'complete');
});

test('several instructions run the first clause now and hand back the rest', async () => {
  const calls: DecisionRequest<Record<string, DecisionQuestion>>[] = [];
  const result = await interpretCommand(jev((s) => ({
    split: s.clauses ? 'split' : undefined,
    action: 'navigate',
    destination: option(s.destinations, (d) => s.text.toLowerCase().includes(d.name.toLowerCase())),
  }), calls), { ...base, text: 'go to projects, go to tasks, go to milestones and show me the first task here' });
  assert.equal(calls.length, 1, 'a clear split costs one call');
  assert.deepEqual(result.plan, { kind: 'navigate', destination: 'projects' });
  assert.deepEqual(result.rest, ['go to tasks', 'go to milestones', 'show me the first task here']);
  calls.length = 0;
  const whole = await interpretCommand(jev((s) => ({
    split: s.clauses ? 'whole' : undefined,
    action: 'navigate',
    destination: option(s.destinations, (d) => d.name === 'Projects'),
  }), calls), { ...base, text: 'go to projects and then open it' });
  assert.equal(calls.length, 2, 'read as one instruction, the whole text is evaluated next');
  assert.deepEqual(whole.rest, []);

  const single = await interpretCommand(jev(() => ({ action: 'navigate', destination: 'dest_0' }), calls), {
    ...base, text: 'go to projects and tasks', allowSplit: false,
  });
  assert.equal(single.rest.length, 0);
});

test('questions go to Lucid and low-confidence actions do nothing', async () => {
  assert.equal((await interpretCommand(jev(() => ({ action: 'lucid' })), { ...base, text: 'how should I plan my week' })).plan.kind, 'lucid');
  assert.equal((await interpretCommand(jev(() => ({ action: { choice: 'complete', confidence: 0.4 } })), { ...base, text: 'hmm' })).plan.kind, 'unclear');
  const moved = await interpretCommand(jev(() => ({ action: 'move', item: 'task_0', project: 'inbox' })), { ...base, text: 'move it to the inbox' });
  assert.deepEqual(moved.plan, { kind: 'move', task: { id: base.tasks[0]!.id, title: 'Call the dentist' }, projectId: null, projectName: null });
});

test('reply dates read like speech', () => {
  const tz = 'Asia/Kolkata';
  assert.equal(friendlyDate('2026-09-25T12:30:00Z', tz, capturedAt, true), 'today at 6 PM');
  assert.equal(friendlyDate('2026-09-25T18:30:00Z', tz, capturedAt, false), 'tomorrow');
  assert.equal(friendlyDate('2026-09-28T18:30:00Z', tz, capturedAt, false), 'Tuesday');
  assert.equal(friendlyDate('2026-10-10T18:30:00Z', tz, capturedAt, false), 'Sun 11 Oct');
});

test('referenced days are whole local days, including past ones', () => {
  const tz = 'Asia/Kolkata';
  assert.deepEqual(referencedDays('the thing I added yesterday', capturedAt, tz), [{ start: '2026-09-23T18:30:00Z', end: '2026-09-24T18:30:00Z' }]);
  assert.deepEqual(referencedDays('the one due tomorrow', capturedAt, tz), [{ start: '2026-09-25T18:30:00Z', end: '2026-09-26T18:30:00Z' }]);
  assert.equal(referencedDays('what I added last week', capturedAt, tz)[0]?.start, '2026-09-14T18:30:00Z');
  assert.deepEqual(referencedDays('complete the dentist one', capturedAt, tz), []);
  assert.deepEqual(localDays(capturedAt, tz), { start: '2026-09-24T18:30:00Z', end: '2026-09-25T18:30:00Z' });
});

test('an item named word for word needs less confidence, and an unsure open offers a tap', async () => {
  const named = await interpretCommand(jev((s) => ({
    action: 'open',
    item: { choice: option(s.items, (i) => i.name === 'Office'), confidence: 0.66 },
  })), { ...base, text: 'open the office project' });
  assert.equal(named.plan.kind === 'open' && named.plan.item.title, 'Office');

  const paraphrased = await interpretCommand(jev((s) => ({
    action: 'open',
    item: { choice: option(s.items, (i) => i.title === 'Order printer ink'), confidence: 0.66 },
  })), { ...base, text: 'open the ink one' });
  assert.equal(paraphrased.plan.kind, 'clarify');
  assert.equal(paraphrased.plan.kind === 'clarify' && paraphrased.plan.question, 'Did you mean “Order printer ink”?');

  const unsure = await interpretCommand(jev((s) => ({
    action: { choice: 'open', confidence: 0.39 },
    item: { choice: 'none', confidence: 0.9, probabilities: { none: 0.6, [option(s.items, (i) => i.name === 'Groceries')]: 0.3 } },
  })), { ...base, text: 'groceries' });
  assert.equal(unsure.plan.kind === 'clarify' && unsure.plan.options[0]?.step.kind, 'open');
});

test('unsure between two actions, both readings are offered as ready steps', async () => {
  let named: string[] = [];
  const plan = await interpretCommand(jev((s) => {
    named = (s as unknown as { named: string[] }).named;
    return {
      action: { choice: 'create_task', confidence: 0.45, probabilities: { create_task: 0.5, complete: 0.4, unclear: 0.1 } },
      item: { choice: option(s.items, (i) => i.title === 'Call the dentist'), confidence: 0.68 },
    };
  }), { ...base, text: 'complete call the dentist' });
  assert.deepEqual(named, ['task: Call the dentist']);
  assert.equal(plan.plan.kind, 'clarify');
  if (plan.plan.kind !== 'clarify') return;
  assert.deepEqual(plan.plan.options.map((o) => o.label), ['Add “Complete call the dentist”', 'Complete “Call the dentist”']);
});

test('words that name an item exactly settle an unsure action or target', async () => {
  const done = await interpretCommand(jev((s) => ({
    action: { choice: 'complete', confidence: 0.62 },
    item: { choice: option(s.items, (i) => i.title === 'Order printer ink'), confidence: 0.61 },
  })), { ...base, text: 'complete order printer ink' });
  assert.equal(done.plan.kind, 'complete');

  const project = await interpretCommand(jev(() => ({ action: 'open', item: 'none', destination: 'none' })), { ...base, text: 'open groceries' });
  assert.equal(project.plan.kind === 'open' && project.plan.item.title, 'Groceries');
});

test('a slight lean towards splitting still splits, so no step is silently dropped', async () => {
  const result = await interpretCommand(jev((s) => ({
    split: s.clauses ? { choice: 'split', confidence: 0.54 } : undefined,
    action: 'navigate',
    destination: option(s.destinations, (d) => d.name === 'Projects'),
  })), { ...base, text: 'go to projects, open groceries and show me the first task' });
  assert.deepEqual(result.plan, { kind: 'navigate', destination: 'projects' });
  assert.deepEqual(result.rest, ['open groceries', 'show me the first task']);
});

test('readings that agree are one step, and looking around needs less certainty than editing', async () => {
  const agree = await interpretCommand(jev((s) => ({
    action: { choice: 'open', confidence: 0.4, probabilities: { open: 0.5, navigate: 0.45, unclear: 0.05 } },
    destination: option(s.destinations, (d) => d.name === 'Projects'),
  })), { ...base, text: 'take me to my projects' });
  assert.deepEqual(agree.plan, { kind: 'navigate', destination: 'projects' });

  const look = await interpretCommand(jev((s) => ({
    action: { choice: 'navigate', confidence: 0.58 },
    destination: option(s.destinations, (d) => d.name === 'Projects'),
  })), { ...base, text: 'take me to my projects' });
  assert.deepEqual(look.plan, { kind: 'navigate', destination: 'projects' });

  const edit = await interpretCommand(jev(() => ({ action: { choice: 'complete', confidence: 0.58 }, item: 'task_1' })), { ...base, text: 'wrap up printer ink' });
  assert.notEqual(edit.plan.kind, 'complete');
});

test('a task can be deleted, as a step the phone holds back for Undo', async () => {
  const result = await interpretCommand(jev((s) => ({
    action: 'delete', item: option(s.items, (i) => i.onScreen === 1),
  })), { ...base, text: 'delete the first one' });
  assert.deepEqual(result.plan, { kind: 'delete', task: { id: base.tasks[0]!.id, title: 'Call the dentist' } });
  assert.equal(replyFor(result.plan, base.destinations), 'Deleted “Call the dentist”.');
});

const dentist = (s: State) => option(s.items, (i) => i.title === 'Call the dentist');
const wordsFor = (s: State, w: string) => option(s.words ?? [], (x) => x.words === w);

test('a comment on a task named by its words, in the words that follow "saying"', async () => {
  const text = 'add a comment to call the dentist saying bring the insurance card';
  const calls: DecisionRequest<Record<string, DecisionQuestion>>[] = [];
  const { plan } = await interpretCommand(jev((s) => ({
    action: 'edit', edit: 'comment', item: dentist(s), words: wordsFor(s, 'Bring the insurance card'),
  }), calls), { ...base, text, allowSplit: false });
  assert.deepEqual(plan, { kind: 'comment', task: { id: base.tasks[0]!.id, title: 'Call the dentist' }, text: 'Bring the insurance card' });
  const offered = (calls[0]!.state as unknown as State).words!.map((w) => w.words);
  assert.ok(offered.includes('Bring the insurance card'), offered.join(' | '));
  assert.equal(replyFor(plan, base.destinations), 'Commented on “Call the dentist”: “Bring the insurance card”.');
});

test('rename, status, priority and repeat of a named task', async () => {
  const run = (text: string, picks: Script) => interpretCommand(jev(picks), { ...base, text, allowSplit: false }).then((r) => r.plan);
  const task = { id: base.tasks[0]!.id, title: 'Call the dentist' };
  assert.deepEqual(
    await run('rename call the dentist to call the orthodontist', (s) => ({ action: 'edit', edit: 'rename', item: dentist(s), words: wordsFor(s, 'Call the orthodontist') })),
    { kind: 'rename', task, title: 'Call the orthodontist' });
  assert.deepEqual(await run('mark call the dentist blocked', (s) => ({ action: 'edit', edit: 'blocked', item: dentist(s) })),
    { kind: 'set_status', task, status: 'blocked' });
  assert.deepEqual(await run('make call the dentist high priority', (s) => ({ action: 'edit', edit: 'priority', item: dentist(s) })),
    { kind: 'priority', task, priority: 200 });
  assert.deepEqual(await run('make call the dentist repeat every month', (s) => ({ action: 'edit', edit: 'repeat', item: dentist(s) })),
    { kind: 'repeat', task, frequency: 'monthly' });
  assert.deepEqual(await run('read the comments on call the dentist', (s) => ({ action: 'edit', edit: 'read_comments', item: dentist(s) })),
    { kind: 'read', task, what: 'comments' });
});

test('a reminder for a day with no time is at 9 in the morning, there', async () => {
  const { plan } = await interpretCommand(jev((s) => ({
    action: 'edit', edit: 'remind', item: dentist(s), when: s.dates[0]?.option,
  })), { ...base, text: 'remind me about call the dentist tomorrow', allowSplit: false });
  assert.equal(plan.kind, 'remind');
  if (plan.kind !== 'remind') return;
  assert.equal(plan.reminderAt, '2026-09-26T03:30:00Z');
  assert.equal(plan.reminderLabel, 'tomorrow at 9 AM');
});

test('named relative reminders keep calendar rules rather than a date guessed from the clock', async () => {
  const run = (words: string) => interpretCommand(jev((s) => ({
    action: 'edit', edit: 'remind', item: dentist(s), when: s.dates[0]?.option,
  })), { ...base, text: `remind me about call the dentist ${words}`, allowSplit: false });
  const { plan } = await run('the day before at 10pm');
  assert.deepEqual(plan, { kind: 'remind_recurring', task: { id: base.tasks[0]!.id, title: 'Call the dentist' }, rule: { daysBefore: 1, time: '22:00' } });
  assert.match(replyFor(plan, base.destinations), /every occurrence/);
  for (const words of ['the day before at 10', '40 days before at 10pm', 'the day before']) {
    assert.equal((await run(words)).plan.kind, 'unclear', words);
  }
});

test('an edit with no words to use, or no task, is never guessed', async () => {
  const none = await interpretCommand(jev((s) => ({ action: 'edit', edit: 'priority', item: dentist(s) })),
    { ...base, text: 'change the priority of call the dentist', allowSplit: false });
  assert.equal(none.plan.kind, 'unclear', 'no level said');
  const noTask = await interpretCommand(jev(() => ({ action: 'edit', edit: 'blocked', item: 'none' })),
    { ...base, text: 'mark it blocked', allowSplit: false });
  assert.notEqual(noTask.plan.kind, 'set_status');
});

test('words naming one kind of edit settle it when Jev is unsure which', async () => {
  const { plan } = await interpretCommand(jev((s) => ({
    action: 'edit', edit: { choice: 'none', confidence: 0.2 }, item: dentist(s), when: s.dates[0]?.option,
  })), { ...base, text: 'remind me about call the dentist tomorrow at 10 am', allowSplit: false });
  assert.equal(plan.kind, 'remind');
  const two = await interpretCommand(jev((s) => ({
    action: 'edit', edit: { choice: 'none', confidence: 0.2 }, item: dentist(s),
  })), { ...base, text: 'add a comment to call the dentist saying this is important', allowSplit: false });
  assert.equal(two.plan.kind, 'unclear', 'a comment and a priority are both named');
});

test('a task named word for word is the one edited when Jev picks none', async () => {
  const { plan } = await interpretCommand(jev((s) => ({
    action: 'edit', edit: 'subtasks', item: 'none', words: wordsFor(s, 'Book, pay'),
  })), { ...base, text: 'add subtasks to call the dentist: book, pay', allowSplit: false });
  assert.deepEqual(plan, { kind: 'add_subtasks', task: { id: base.tasks[0]!.id, title: 'Call the dentist' }, titles: ['Book', 'Pay'] });
});
