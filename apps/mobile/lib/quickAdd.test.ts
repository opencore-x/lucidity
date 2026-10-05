import test from 'node:test';
import assert from 'node:assert/strict';
import type { Project } from '@lucidity/shared';
import { parseQuickAdd } from '@lucidity/shared/quick-add';
import { applyChoices, dateChipLabel, draftFields, placeOnScreen, quickAddDraft, quickAddProjects, readSpokenDue, readSpokenTask, rewriteForChoice } from './quickAdd';
import { splitTaskInput, taskTitleInput } from './taskInput';

// Wednesday 23 September 2026, 17:30 local.
const now = new Date(2026, 8, 23, 17, 30);
const projects = [{ id: 'p-health', name: 'Health', key: 'HLTH' }];

test('the first paragraph becomes the title and the rest becomes the description', () => {
  const title = 'The task page should also have goal button';
  const description = 'A small button like the way we have for projects and milestones';
  const draft = quickAddDraft(`${title}\n\n${description}`, []);
  assert.deepEqual(draft, { title, description });
  assert.deepEqual(draftFields(draft), { description });
  assert.deepEqual(splitTaskInput(`${title}\n${description}`), draft);
});

test('pasted paragraphs keep their line breaks and Markdown indentation', () => {
  const input = '\r\n  Plan launch  \r\n \r\n    Keep this indented\r\n\r\n- iPhone\r\n- Android\r\n';
  assert.deepEqual(splitTaskInput(input), {
    title: 'Plan launch',
    description: '    Keep this indented\n\n- iPhone\n- Android',
  });
  assert.deepEqual(splitTaskInput('Task\u2028Details\u2029More'), {
    title: 'Task', description: 'Details\nMore',
  });
});

test('long single-line titles stay whole and blank paragraphs do not add a description', () => {
  const title = 'A title long enough to wrap across several visual lines in the task composer';
  assert.deepEqual(splitTaskInput(`  ${title}\n\n \t`), { title });
  assert.deepEqual(splitTaskInput('\n\t '), { title: '' });
});

test('description dates and hashtags stay text instead of setting task fields', () => {
  const text = 'Plan the launch\n\nCompare tomorrow with Sunday in #health';
  assert.deepEqual(parseQuickAdd(taskTitleInput(text), { now, projects }), []);
  const draft = quickAddDraft(text, parseQuickAdd(text, { now, projects }), ['date:tomorrow']);
  assert.deepEqual(draft, {
    title: 'Plan the launch', description: 'Compare tomorrow with Sunday in #health',
  });
  assert.deepEqual(draftFields(draft), { description: draft.description });
});

test('title chips still set fields while description words and paragraph breaks survive', () => {
  const description = 'Discuss Sunday in #health\n\nKeep every detail.';
  const text = `\nWalk tomorrow #health\n\n${description}`;
  const tokens = parseQuickAdd(taskTitleInput(text), { now, projects });
  const draft = quickAddDraft(text, tokens);
  assert.deepEqual(draft, {
    title: 'Walk', description, projectId: 'p-health', dueDate: new Date(2026, 8, 24),
  });
  assert.deepEqual(draftFields(draft), {
    description, projectId: 'p-health', dueDate: new Date(2026, 8, 24),
  });
  const date = tokens.find((token) => token.kind === 'date')!;
  assert.equal(rewriteForChoice(text, date, {
    kind: 'date', date: { year: 2026, month: 9, day: 28 }, time: null,
  }, projects, now), `\nWalk Monday #health\n\n${description}`);
});

test('only projects a task can be filed into are offered', () => {
  const rows = [
    { id: 'a', name: 'Health', key: 'HLTH', isArchived: false, userAccess: 'owner' },
    { id: 'b', name: 'Old', key: 'OLD', isArchived: true, userAccess: 'owner' },
    { id: 'c', name: 'Shared', key: 'SHR', isArchived: false, userAccess: 'view' },
    { id: 'd', name: 'Procurement', key: 'PROC', isArchived: false, userAccess: 'edit' },
  ] as unknown as Project[];
  assert.deepEqual(quickAddProjects(rows).map((p) => p.id), ['a']);
});

test('a draft strips the recognised words and sets local due date and project', () => {
  const text = 'Walk on Sunday at 6 pm #health';
  const draft = quickAddDraft(text, parseQuickAdd(text, { now, projects }));
  assert.equal(draft.title, 'Walk');
  assert.equal(draft.projectId, 'p-health');
  assert.equal(draft.dueDate?.getTime(), new Date(2026, 8, 27, 18, 0).getTime());
});

test('date-only deadlines land on local midnight, like the task sheet pickers', () => {
  const text = 'File taxes tomorrow';
  const draft = quickAddDraft(text, parseQuickAdd(text, { now, projects }));
  assert.equal(draft.dueDate?.getTime(), new Date(2026, 8, 24).getTime());
});

test('a choice made from a chip replaces what was recognised', () => {
  const text = 'Walk Sunday #health';
  const tokens = parseQuickAdd(text, { now, projects });
  const date = tokens.find((t) => t.kind === 'date')!;
  const project = tokens.find((t) => t.kind === 'project')!;
  const chosen = applyChoices(tokens, {
    [date.key]: { kind: 'date', date: { year: 2026, month: 10, day: 2 }, time: { hour: 7, minute: 15 } },
    [project.key]: { kind: 'project', projectId: 'p-home', name: 'Home' },
  });
  const draft = quickAddDraft(text, chosen);
  assert.equal(draft.dueDate?.getTime(), new Date(2026, 9, 2, 7, 15).getTime());
  assert.equal(draft.projectId, 'p-home');
  assert.equal(draft.title, 'Walk');
});

test('chip labels read like a person would say the date', () => {
  assert.equal(dateChipLabel({ year: 2026, month: 9, day: 23 }, null, now), 'Today');
  assert.equal(dateChipLabel({ year: 2026, month: 9, day: 24 }, { hour: 18, minute: 0 }, now), 'Tomorrow, 6:00 PM');
  assert.equal(dateChipLabel({ year: 2026, month: 9, day: 27 }, null, now), 'Sun');
  assert.equal(dateChipLabel({ year: 2026, month: 10, day: 4 }, null, now), 'Sun 4 Oct');
  assert.equal(dateChipLabel({ year: 2027, month: 1, day: 5 }, null, now), 'Tue 5 Jan 2027');
});

test('a date kept as text is sent as a deliberate "no date"', async () => {
  const { draftFields } = await import('./quickAdd');
  const text = 'Call mom tomorrow';
  const [date] = parseQuickAdd(text, { now, projects });
  const kept = parseQuickAdd(text, { now, projects, ignore: [date!.key] });
  const draft = quickAddDraft(text, kept, [date!.key]);
  assert.equal(draft.title, 'Call mom tomorrow');
  assert.equal(draft.noDate, true);
  assert.deepEqual(draftFields(draft), { dueDate: null });
  // Nothing recognised and nothing declined: the screen's defaults apply untouched.
  assert.deepEqual(draftFields(quickAddDraft('Buy milk', [])), {});
});

test('changing a chip rewrites the words in the field, not just the saved value', async () => {
  const { rewriteForChoice } = await import('./quickAdd');
  const all = [...projects, { id: 'p-work', name: 'Work', key: 'WORK' }];
  const text = 'Walk Sunday at 6 pm #health';
  const [date, project] = parseQuickAdd(text, { now, projects: all });
  const monday = rewriteForChoice(text, date!, { kind: 'date', date: { year: 2026, month: 9, day: 28 }, time: { hour: 18, minute: 0 } }, all, now);
  assert.equal(monday, 'Walk Monday at 6pm #health');
  const work = rewriteForChoice(text, project!, { kind: 'project', projectId: 'p-work', name: 'Work' }, all, now);
  assert.equal(work, 'Walk Sunday at 6 pm #Work');
  // Removing the time keeps the day in words.
  assert.equal(
    rewriteForChoice(text, date!, { kind: 'date', date: date!.kind === 'date' ? date!.date : { year: 0, month: 0, day: 0 }, time: null }, all, now),
    'Walk Sunday #health'
  );
  // 7am today has already passed at 17:30, so "today at 7am" would read as tomorrow. Rather than
  // write words that mean something else, the caller keeps the choice as an override.
  assert.equal(
    rewriteForChoice(text, date!, { kind: 'date', date: { year: 2026, month: 9, day: 23 }, time: { hour: 7, minute: 0 } }, all, now),
    null
  );
});

test('a chip change never writes words the typist already kept as text', async () => {
  const { rewriteForChoice } = await import('./quickAdd');
  // "Sunday" is kept as text, then the tomorrow chip is changed to Sunday. Writing "due Sunday"
  // would make the new words match the kept ones and the chip would vanish.
  const text = 'Sunday standup notes, due tomorrow';
  const ignore = ['date:sunday'];
  const [tomorrow] = parseQuickAdd(text, { now, ignore });
  assert.equal(tomorrow?.text, 'tomorrow');
  const sunday = { kind: 'date' as const, date: { year: 2026, month: 9, day: 27 }, time: null };
  assert.equal(rewriteForChoice(text, tomorrow!, sunday, [], now, ignore), null);
  // The caller keeps it as an override instead, and that is what gets saved.
  const draft = quickAddDraft(text, applyChoices(parseQuickAdd(text, { now, ignore }), { [tomorrow!.key]: sunday }), ignore);
  assert.equal(draft.title, 'Sunday standup notes');
  assert.equal(draft.dueDate?.getTime(), new Date(2026, 8, 27).getTime());
});

test('a task said out loud reads like one typed into the composer', () => {
  const places = [...projects, { id: 'p-shopping', name: 'Shopping List', key: null }];
  // Wednesday 23 September 2026, 17:30: "monday" is the 28th.
  assert.deepEqual(readSpokenTask('go for a movie on monday six pm', places, now), {
    title: 'Go for a movie', dueDate: new Date(2026, 8, 28, 18, 0), hasTime: true, dueLabel: 'Mon, 6:00 PM',
    projectId: null, projectName: null,
  });
  const milk = readSpokenTask('buy milk tomorrow to the shopping list', places, now);
  assert.deepEqual([milk.title, milk.dueLabel, milk.projectName], ['Buy milk', 'Tomorrow', 'Shopping List']);
  const typed = readSpokenTask('stretch at half past seven #health', places, now);
  assert.deepEqual([typed.title, typed.dueLabel, typed.projectId], ['Stretch', 'Today, 7:30 PM', 'p-health']);
  assert.deepEqual(readSpokenTask('buy six eggs', places, now).title, 'Buy six eggs');
  assert.equal(readSpokenTask('by a new car', places, now).title, 'Buy a new car');
  const byFriday = readSpokenTask('send the report by friday', places, now);
  assert.deepEqual([byFriday.title, byFriday.dueLabel], ['Send the report', 'Fri']);
});

test('a spoken task with no project lands in the project on screen', () => {
  const here = { projectId: 'p-goa', projectName: 'Vacation in goa', milestoneId: 'm-flights' };
  const task = readSpokenTask('book the hotel', [], now);
  assert.deepEqual(
    [placeOnScreen(task, 'add book the hotel', here).projectName, placeOnScreen(task, 'add book the hotel', here).milestoneId],
    ['Vacation in goa', 'm-flights']
  );
  const named = readSpokenTask('buy milk to the shopping list', [{ id: 'p-shop', name: 'Shopping List', key: null }], now);
  assert.equal(placeOnScreen(named, 'add buy milk to the shopping list', here).projectId, 'p-shop', 'a named project wins');
  assert.equal(placeOnScreen(task, 'add book the hotel to my inbox', here).projectId, null, 'asking for the Inbox wins');
  assert.equal(placeOnScreen(task, 'add book the hotel', null).projectId, null, 'nowhere in particular');
});

test('a due date said out loud for a task that exists', () => {
  assert.deepEqual(readSpokenDue('tomorrow at five pm', now), { dueDate: new Date(2026, 8, 24, 17, 0), hasTime: true, dueLabel: 'Tomorrow, 5:00 PM' });
  assert.equal(readSpokenDue('friday', now)?.dueLabel, 'Fri');
  assert.equal(readSpokenDue('the moon', now), null);
});
