import assert from 'node:assert/strict';
import test from 'node:test';
import { addedTaskWords, answerTo, choiceBySaying, describeLocalStep, frequencyIn, isDismissal, isTaskEditPhrase, priorityIn, ordinalReference, namedTarget, organizationFor, phoneOnlyEdit, pickByOrdinal, planLocally, priorityLabel, listQuestion, planListQuestion, projectEdit, resolveLocalCommand, spokenProject, taskEdit, taskSearchWords, type LocalCommandContext } from './commandLocal.js';

const context: LocalCommandContext = {
  projects: [
    { id: 'p-lucidity', name: 'Lucidity' },
    { id: 'p-finance', name: 'Finance 💵' },
    { id: 'p-side', name: 'Side Project' },
    { id: 'p-notes', name: 'Notes' },
    { id: 'p-chores-1', name: 'Chores' },
    { id: 'p-chores-2', name: 'chores' },
  ],
  milestones: [{ id: 'm-q3', name: 'Q3 launch' }],
};
const go = (destination: string) => ({ kind: 'navigate', destination });
const open = (kind: string, id: string, title: string) => ({ kind: 'open', item: { kind, id, title } });

test('places, however they are asked for', () => {
  for (const [said, destination] of [
    ['Open projects.', 'projects'],
    ['Can you take me to my projects please', 'projects'],
    ['Show me all of my projects', 'projects'],
    ['projects', 'projects'],
    ['Go to the inbox', 'inbox'],
    ['Today', 'today'],
    ["What's due today?", 'today'],
    ['go home', 'dash'],
    ['open my day', 'plan'],
    ['open daily plan', 'plan'],
    ['open the deck', 'deck'],
    ['open the settings page', 'settings'],
    ['show me my tasks', 'search'],
    ['I want to go to my messages', 'chat'],
    ['switch over to teams', 'team'],
    ['Open task', 'search'],
    ['open project', 'projects'],
    ['show me my milestone', 'milestones'],
    ['open milestone', 'milestones'],
    ['open setting', 'settings'],
    ['open chats', 'chat'],
    ['open message', 'chat'],
    ['open habit', 'habits'],
  ] as const) assert.deepEqual(resolveLocalCommand(said, context), go(destination), said);
});

test('"get to" asks for a place, only at the start', () => {
  assert.deepEqual(resolveLocalCommand('Get to API key', context), go('api_key'), 'said to Fast AI on 2026-09-27');
  assert.deepEqual(resolveLocalCommand('get to the inbox please', context), go('inbox'));
  assert.deepEqual(resolveLocalCommand('get to Lucidity', context), open('project', 'p-lucidity', 'Lucidity'));
  const withWork = { ...context, projects: [...context.projects, { id: 'p-work', name: 'Work' }] };
  for (const said of ['I need to get to work', 'I want to get to the inbox', 'get to work on the report', 'get to inbox zero', 'get to it', 'get today'])
    assert.equal(resolveLocalCommand(said, withWork), null, said);
});

test('"API" on its own is the API key screen', () => {
  for (const said of ['Navigate to API', 'open the API', 'API', 'open API settings']) // the first said to Fast AI on 2026-09-27
    assert.deepEqual(resolveLocalCommand(said, context), go('api_key'), said);
  const withApi = { ...context, projects: [...context.projects, { id: 'p-api', name: 'API' }] };
  assert.equal(resolveLocalCommand('open API', withApi), null, 'the screen, or the project');
  assert.deepEqual(resolveLocalCommand('open the API project', withApi), open('project', 'p-api', 'API'));
  for (const said of ['Navigate to ABI', 'open the API docs', 'fix the API'])
    assert.equal(resolveLocalCommand(said, context), null, said);
});

test('places inside other places, by name or together with where they sit', () => {
  for (const [said, destination] of [
    ['open voice', 'voice'],
    ['open voice settings', 'voice'],
    ['go to the voice setting', 'voice'],
    ['take me to settings voice', 'voice'],
    ['open voice in settings', 'voice'],
    ['open the tab bar settings', 'tab_bar'],
    ['open apple watch settings', 'apple_watch'],
    ['show me my automations', 'automations'],
    ['open computer settings', 'computer_settings'],
    ['open my computer', 'computer'],
    ['open organizations', 'team'],
    ['open organization settings', 'organizations'],
    ['open my profile', 'profile'],
    ['open profile settings', 'edit_profile'],
    ['show me my connections', 'connections'],
    ['open messages connections', 'connections'],
    ['open the weekly review', 'weekly_review'],
    ['open card studio', 'card_studio'],
  ] as const) assert.deepEqual(resolveLocalCommand(said, context), go(destination), said);
});

test('projects and milestones by name, with the name as people say it', () => {
  assert.deepEqual(resolveLocalCommand('Open Lucidity', context), open('project', 'p-lucidity', 'Lucidity'));
  assert.deepEqual(resolveLocalCommand('take me to the Lucidity project', context), open('project', 'p-lucidity', 'Lucidity'));
  assert.deepEqual(resolveLocalCommand('open finance', context), open('project', 'p-finance', 'Finance 💵'));
  assert.deepEqual(resolveLocalCommand('open side project', context), open('project', 'p-side', 'Side Project'));
  assert.deepEqual(resolveLocalCommand('show me the Q3 launch milestone', context), open('milestone', 'm-q3', 'Q3 launch'));
  assert.deepEqual(resolveLocalCommand('open project Lucidity', context), open('project', 'p-lucidity', 'Lucidity'));
  assert.deepEqual(resolveLocalCommand('open finances', context), open('project', 'p-finance', 'Finance 💵'));
  assert.deepEqual(resolveLocalCommand('open the q3 launches milestone', context), open('milestone', 'm-q3', 'Q3 launch'));
});

test('anything that could mean two things, or more than a place, goes to Jev', () => {
  for (const said of [
    'open notes', // the Notes screen, or the project called Notes
    'open note', // the same, said in the singular
    'open chores', // two projects
    'Lucidity', // a bare name could be a task title
    'show me the first task in it',
    'add buy milk tomorrow',
    'open lucidity and buy milk',
    'complete car wash',
    'open',
  ]) assert.equal(resolveLocalCommand(said, context), null, said);
  assert.deepEqual(resolveLocalCommand('open the notes project', context), open('project', 'p-notes', 'Notes'));
});

test('the first clause runs on the phone and the rest wait their turn', () => {
  const plan = planLocally('Take me to my projects, open Lucidity and show me the first task in it', context);
  assert.deepEqual(plan, { step: go('projects'), rest: ['open Lucidity', 'show me the first task in it'] });
  assert.deepEqual(planLocally('open Lucidity', context, true)?.step, open('project', 'p-lucidity', 'Lucidity'));
  assert.equal(planLocally('show me the first task in it', context, true), null);
  assert.equal(planLocally('show me the first task, then go to projects', context), null, 'Jev reads it whole');
});

test('replies match the API wording', () => {
  assert.equal(describeLocalStep(go('projects') as never), 'Opening Projects.');
  assert.equal(describeLocalStep(open('project', 'p-lucidity', 'Lucidity') as never), 'Opening “Lucidity”.');
});

test('a new task, only when the instruction certainly is one', () => {
  for (const [said, words] of [
    ['Add buy milk tomorrow to the shopping list.', 'buy milk tomorrow to the shopping list'],
    ['add a new task by grocery online', 'by grocery online'],
    ['Can you add a task to call mom', 'call mom'],
    ['create a new task called review the PR', 'review the PR'],
    ['remind me to water the plants at six', 'water the plants at six'],
    ['add apples', 'apples'],
    ['add a new task', ''],
    ['new task', ''],
    ["let's create a new task", ''],
    ["Let's create a new task, call it by a new car.", 'by a new car'],
    ['I want you to add a task and call it pay rent', 'pay rent'],
    ['create a task named renew passport', 'renew passport'],
    ['go ahead and add milk', 'milk'],
    ['Add a new task here say', ''],
    ['add a task here called book the hotel', 'book the hotel'],
    ['add book the hotel in this project', 'book the hotel'],
    ['add a task say pack the bags', 'pack the bags'],
  ] as const) assert.equal(addedTaskWords(said), words, said);
  for (const said of ['new york trip planning', 'create a project called Garden', "let's create a new project", 'go for a movie on monday six pm', 'open projects', 'I need to call mom', 'i want you to add few tasks to this newly added project', 'add three tasks for the trip'])
    assert.equal(addedTaskWords(said), null, said);
});

test('a project named at the end of a new task, as it is said', () => {
  const projects = [...context.projects, { id: 'p-shopping', name: 'Shopping List' }];
  assert.deepEqual(spokenProject('buy milk tomorrow to the shopping list', projects), { projectId: 'p-shopping', projectName: 'Shopping List', words: 'buy milk tomorrow' });
  assert.deepEqual(spokenProject('fix the login in Lucidity', projects), { projectId: 'p-lucidity', projectName: 'Lucidity', words: 'fix the login' });
  assert.deepEqual(spokenProject('call the bank for the finances project', projects), { projectId: 'p-finance', projectName: 'Finance 💵', words: 'call the bank' });
  assert.equal(spokenProject('sort the laundry for chores', projects), null, 'two projects are called Chores');
  assert.equal(spokenProject('go for a movie on monday', projects), null);
});

test('a word or two that ends Act, and only on its own', () => {
  for (const said of ['Done.', "That's all, thanks", 'Stop', 'cancel', 'never mind', 'Okay, bye.', 'No thanks', 'thank you', "I'm done", 'nothing else'])
    assert.equal(isDismissal(said), true, said);
  for (const said of ['stop the timer task', 'done with the report', 'cancel the dentist appointment', 'open projects', 'add thank you cards'])
    assert.equal(isDismissal(said), false, said);
});

test("standups and procurement, in the organization you mean", () => {
  const orgs = [{ id: 'o-neu', name: 'Neucleosoft' }, { id: 'o-open', name: 'OpenCore' }];
  const withOrgs = { ...context, organizations: orgs };
  for (const [said, place] of [
    ['open procurement', 'procurement'], ['Open stand-up', 'standups'], ['open daily standup', 'standups'],
    ['show me the purchase requests', 'procurement'],
  ] as const) assert.deepEqual(resolveLocalCommand(said, withOrgs), go(place), said);
  assert.deepEqual(resolveLocalCommand('open neucleosoft procurement', withOrgs), { kind: 'navigate', destination: 'procurement', organizationId: 'o-neu' });
  assert.deepEqual(resolveLocalCommand('show the standups for OpenCore', withOrgs), { kind: 'navigate', destination: 'standups', organizationId: 'o-open' });

  const where = { onScreen: null as string | null, selected: null as string | null, organizations: orgs };
  const procurement = go('procurement') as never;
  assert.deepEqual(organizationFor(procurement, { ...where, onScreen: 'o-neu', selected: 'o-open' }), { step: { kind: 'navigate', destination: 'procurement', organizationId: 'o-neu' }, organization: orgs[0] }, 'the one on screen');
  assert.deepEqual(organizationFor(procurement, { ...where, selected: 'o-open' }), { step: { kind: 'navigate', destination: 'procurement', organizationId: 'o-open' }, organization: orgs[1] }, 'the Team tab selection');
  assert.deepEqual(organizationFor(procurement, where), { choose: orgs }, 'nothing to go on: ask');
  assert.deepEqual(organizationFor(procurement, { ...where, organizations: [orgs[0]!] })?.step, { kind: 'navigate', destination: 'procurement', organizationId: 'o-neu' }, 'the only one');
  assert.equal(organizationFor(go('projects') as never, where), null, 'not a place of an organization');
});

test('changes to the task that is open, said without naming it', () => {
  const projects = [...context.projects, { id: 'p-shopping', name: 'Shopping List' }];
  for (const [said, edit] of [
    ['add a due date tomorrow at 5', { kind: 'due', words: 'tomorrow at 5' }],
    ['make it due Friday', { kind: 'due', words: 'friday' }],
    ['push it to next monday', { kind: 'due', words: 'next monday' }],
    ['add a due date', { kind: 'due', words: '' }],
    ['remove the due date', { kind: 'clearDue' }],
    ['move it to Lucidity', { kind: 'move', projectId: 'p-lucidity', projectName: 'Lucidity' }],
    ['add to project shopping list', { kind: 'move', projectId: 'p-shopping', projectName: 'Shopping List' }],
    ['put this in the inbox', { kind: 'move', projectId: null, projectName: null }],
    ['mark it done', { kind: 'status', status: 'complete' }],
    ['complete this', { kind: 'status', status: 'complete' }],
    ['reopen it', { kind: 'status', status: 'reopen' }],
    ['start working on it', { kind: 'status', status: 'start' }],
    ['delete this task', { kind: 'delete' }],
    ['Close the task', { kind: 'close' }],
    ['close this task', { kind: 'close' }],
  ] as const) assert.deepEqual(taskEdit(said, projects), edit, said);
  assert.deepEqual(taskEdit('move it to tomorrow', projects), { kind: 'due', words: 'tomorrow' }, 'not a project: a date');
  for (const said of ['add buy milk', 'open projects', 'move it to the moon project', 'what is this about'])
    assert.equal(taskEdit(said, projects), null, said);
});

test('"open again" reopens the open task', () => {
  for (const said of ['Open again', 'open it again', 'open this task again', 'open that again please'])
    assert.deepEqual(taskEdit(said, []), { kind: 'status', status: 'reopen' }, said);
  assert.equal(resolveLocalCommand('open again', context), null, 'no place is called that');
  for (const said of ['show it again', 'show again', 'open projects again', 'open the car wash again', 'open it', 'try again', 'open again tomorrow'])
    assert.equal(taskEdit(said, []), null, said);
});

test('"close it down" closes the sheet', () => {
  for (const said of ['Close it down', 'shut it down', 'close the task down please']) // the first said to Fast AI on 2026-09-26
    assert.deepEqual(taskEdit(said, []), { kind: 'close' }, said);
  assert.equal(isDismissal('close it down'), false, 'it closes the sheet, not Fast AI');
  for (const said of ['move it down', 'write it down', 'mark it down', 'hide it down', 'close down the shop', 'close the shop down', 'close down'])
    assert.notEqual(taskEdit(said, [])?.kind, 'close', said);
});

test('going back, and only when that is all it says', () => {
  for (const said of ['Go back', 'back', 'take me back', 'go back to the previous screen', 'previous page', 'Go back please'])
    assert.deepEqual(resolveLocalCommand(said, context), { kind: 'back' }, said);
  assert.deepEqual(resolveLocalCommand('go back to projects', context), go('projects'));
  assert.deepEqual(resolveLocalCommand('Back to home', context), go('dash'), 'said to Fast AI on 2026-09-25');
  assert.equal(resolveLocalCommand('back up the database', context), null);
  assert.equal(describeLocalStep({ kind: 'back' }), 'Going back.');
});

test('the first task, the second one, the last project: counted on the screen', () => {
  const onScreen = [
    { kind: 'project', id: 'p1', title: 'Goa trip' },
    { kind: 'task', id: 't1', title: 'Book flights' },
    { kind: 'task', id: 't2', title: 'Pack' },
    { kind: 'task', id: 't3', title: 'Water the plants' },
  ] as const;
  const here = { ...context, onScreen };
  const task = (id: string, title: string) => open('task', id, title);
  assert.deepEqual(resolveLocalCommand('open the first task', here), task('t1', 'Book flights'));
  assert.deepEqual(resolveLocalCommand('show me the first task in it', here), task('t1', 'Book flights'));
  assert.deepEqual(resolveLocalCommand('open the second one', here), task('t1', 'Book flights'), 'counts every row');
  assert.deepEqual(resolveLocalCommand('open task number 3', here), task('t3', 'Water the plants'));
  assert.deepEqual(resolveLocalCommand('open the 2nd task on the screen', here), task('t2', 'Pack'));
  assert.deepEqual(resolveLocalCommand('open the last task', here), task('t3', 'Water the plants'));
  assert.deepEqual(resolveLocalCommand('open the first project', here), open('project', 'p1', 'Goa trip'));
  assert.equal(resolveLocalCommand('open the fifth task', here), null, 'not that many');
  assert.equal(resolveLocalCommand('the first task', here), null, 'needs a verb');
  assert.equal(resolveLocalCommand('open the first task', context), null, 'nothing on screen');
});

test('a position said on its own, for picking among choices', () => {
  assert.deepEqual(ordinalReference('the second one'), { position: 2 });
  assert.deepEqual(ordinalReference('First.'), { position: 1 });
  assert.deepEqual(ordinalReference('the last one please'), { position: 'last' });
  assert.deepEqual(ordinalReference('number two'), { position: 2 });
  assert.equal(ordinalReference('the second task is done'), null);
  assert.equal(ordinalReference('first thing tomorrow call mom'), null);
  assert.deepEqual(pickByOrdinal(['a', 'b', 'c'].map((id) => ({ id })), { position: 'last' }), { id: 'c' });
});

test('comments and subtasks on the open task, in the words they were said', () => {
  for (const [said, edit] of [
    ['Add a comment that', { kind: 'comment', text: '' }],
    ['add a comment saying the plumber comes at 5', { kind: 'comment', text: 'The plumber comes at 5' }],
    ['Comment: looks good to me.', { kind: 'comment', text: 'Looks good to me' }],
    ['leave a comment on this task, ask Ravi about the invoice', { kind: 'comment', text: 'Ask Ravi about the invoice' }],
    ['add a subtask call the hotel', { kind: 'subtasks', titles: ['Call the hotel'] }],
    ['add a subtask to call the bank', { kind: 'subtasks', titles: ['Call the bank'] }],
    ['add a sub task to this: buy socks and a belt', { kind: 'subtasks', titles: ['Buy socks and a belt'] }],
    ['add subtasks pack, book flights and call the hotel', { kind: 'subtasks', titles: ['Pack', 'Book flights', 'Call the hotel'] }],
    ['add a subtask', { kind: 'subtasks', titles: [] }],
  ] as const) assert.deepEqual(taskEdit(said, []), edit, said);
  assert.deepEqual(answerTo('comment', 'the plumber is coming.'), { kind: 'comment', text: 'The plumber is coming' });
  assert.deepEqual(answerTo('subtask', 'pack the charger'), { kind: 'subtasks', titles: ['Pack the charger'] });
  assert.equal(taskEdit('add buy milk', []), null);
});

test('a comment or subtask is never read as a new task', () => {
  for (const said of ['Add a comment that', 'add a comment saying hello', 'add a subtask call the hotel', 'add subtasks pack and go'])
    assert.equal(addedTaskWords(said), null, said);
});

test('the title and description of the open task', () => {
  for (const [said, edit] of [
    ['Add a description Segovia one day Bharat train', { kind: 'describe', text: 'Segovia one day Bharat train', mode: 'add' }],
    ['add a description', { kind: 'describe', text: '', mode: 'add' }],
    ['description: take the 6 AM Vande Bharat', { kind: 'describe', text: 'Take the 6 AM Vande Bharat', mode: 'add' }],
    ['change the description to meet at platform 4', { kind: 'describe', text: 'Meet at platform 4', mode: 'set' }],
    ['set the description of this task to carry ID proof', { kind: 'describe', text: 'Carry ID proof', mode: 'set' }],
    ['add to the description: bring snacks', { kind: 'describe', text: 'Bring snacks', mode: 'append' }],
    ['add bring snacks to the description', { kind: 'describe', text: 'Bring snacks', mode: 'append' }],
    ['clear the description', { kind: 'clearDescription' }],
    ['rename it to Book the Vande Bharat', { kind: 'rename', title: 'Book the Vande Bharat' }],
    ['rename this task to pack for Goa', { kind: 'rename', title: 'Pack for Goa' }],
    ['change the title to call the travel agent', { kind: 'rename', title: 'Call the travel agent' }],
    ['call it Goa packing list', { kind: 'rename', title: 'Goa packing list' }],
    ['rename it', { kind: 'rename', title: '' }],
  ] as const) assert.deepEqual(taskEdit(said, []), edit, said);
  assert.deepEqual(answerTo('title', 'pack for goa'), { kind: 'rename', title: 'Pack for goa' });
  assert.deepEqual(answerTo('newDescription', 'meet at gate 2'), { kind: 'describe', text: 'Meet at gate 2', mode: 'set' });
  assert.equal(taskEdit('call mom', []), null, 'a call, not a rename');
  assert.equal(addedTaskWords('Add a description Segovia one day Bharat train'), null, 'said to Fast AI on 2026-09-25');
});

test('status and priority of the open task', () => {
  for (const [said, edit] of [
    ['mark it blocked', { kind: 'status', status: 'blocked' }],
    ["it's blocked", { kind: 'status', status: 'blocked' }],
    ['put it on hold', { kind: 'status', status: 'deferred' }],
    ['defer this task', { kind: 'status', status: 'deferred' }],
    ['unblock it', { kind: 'status', status: 'pending' }],
    ['mark it as not started', { kind: 'status', status: 'pending' }],
    ['make it high priority', { kind: 'priority', priority: 200 }],
    ['mark it urgent', { kind: 'priority', priority: 100 }],
    ['give it top priority', { kind: 'priority', priority: 100 }],
    ['set the priority to 300', { kind: 'priority', priority: 300 }],
    ['set priority to low', { kind: 'priority', priority: 800 }],
    ['priority 3', { kind: 'priority', priority: 300 }],
    ['high priority', { kind: 'priority', priority: 200 }],
    ["It's low priority.", { kind: 'priority', priority: 800 }],
    ['set it to priority seven', { kind: 'priority', priority: 700 }],
  ] as const) assert.deepEqual(taskEdit(said, []), edit, said);
  for (const said of ['make it 5', 'priority 5000', 'mark it done'])
    assert.notEqual(taskEdit(said, [])?.kind, 'priority', said);
  assert.equal(phoneOnlyEdit({ kind: 'status', status: 'blocked' }), true);
  assert.equal(phoneOnlyEdit({ kind: 'status', status: 'complete' }), false, 'Jev completes a named task');
  assert.equal(priorityLabel(200), 'high priority');
  assert.equal(priorityLabel(300), 'priority 300');
});

test('repeat, reminder and milestone of the open task', () => {
  const milestones = [{ id: 'm-q3', name: 'Q3 launch' }];
  for (const [said, edit] of [
    ['make it repeat weekly', { kind: 'repeat', frequency: 'weekly' }],
    ['repeat it every day', { kind: 'repeat', frequency: 'daily' }],
    ['make it a monthly task', { kind: 'repeat', frequency: 'monthly' }],
    ['set it to recur annually', { kind: 'repeat', frequency: 'yearly' }],
    ['stop repeating it', { kind: 'repeat', frequency: null }],
    ["don't repeat it", { kind: 'repeat', frequency: null }],
    ['remind me tomorrow at 9', { kind: 'remind', words: 'tomorrow at 9' }],
    ['remind me at 5 pm', { kind: 'remind', words: 'at 5 pm' }],
    ['set a reminder for friday 6pm', { kind: 'remind', words: 'for friday 6pm' }],
    ['remind me in 30 minutes', { kind: 'remind', words: 'in 30 minutes' }],
    ['add a reminder', { kind: 'remind', words: '' }],
    ['change the reminder to 7 pm', { kind: 'remind', words: '7 pm' }],
    ['remove the reminder', { kind: 'clearReminder' }],
    ['add it to the Q3 launch milestone', { kind: 'milestone', name: 'q3 launch' }],
    ['move it to milestone q3 launch', { kind: 'milestone', name: 'q3 launch' }],
    ['move it to Q3 launch', { kind: 'milestone', name: 'q3 launch' }],
    ['take it out of the milestone', { kind: 'milestone', name: null }],
  ] as const) assert.deepEqual(taskEdit(said, context.projects, milestones), edit, said);
  assert.equal(taskEdit('remind me to call mom', []), null, 'a new task');
  assert.deepEqual(taskEdit('move it to Lucidity', context.projects, milestones), { kind: 'move', projectId: 'p-lucidity', projectName: 'Lucidity' });
  assert.deepEqual(taskEdit('move it to tomorrow', context.projects, milestones), { kind: 'due', words: 'tomorrow' });
  assert.deepEqual(answerTo('reminder', 'Tomorrow at 9.'), { kind: 'remind', words: 'Tomorrow at 9' });
  assert.deepEqual(namedTarget(milestones, 'the Q3 launches'), milestones[0]);
});

test('"should" or "will" before the repeat', () => {
  for (const [said, frequency] of [
    ['This task should repeat yearly?', 'yearly'], // said to Fast AI on 2026-09-26
    ['it should recur every month', 'monthly'],
    ['this will repeat weekly', 'weekly'],
  ] as const) assert.deepEqual(taskEdit(said, []), { kind: 'repeat', frequency }, said);
  for (const said of [
    'should it repeat weekly',
    'it should not repeat weekly',
    'the standup should repeat weekly',
    'it should be done weekly',
    'This task should repeat clearly', // "yearly" misheard, which is not ours to guess
  ]) assert.equal(taskEdit(said, []), null, said);
});

test('reading the open task out', () => {
  for (const [said, edit] of [
    ['Read the description', { kind: 'read', what: 'description' }],
    ["what's the description of this task", { kind: 'read', what: 'description' }],
    ['Read the description of this first task', { kind: 'read', what: 'description', position: 1 }],
    ['read the comments', { kind: 'read', what: 'comments' }],
    ['read it to me', { kind: 'read', what: 'all' }],
    ['read the second task', { kind: 'read', what: 'all', position: 2 }],
    ['what does it say', { kind: 'read', what: 'all' }],
  ] as const) assert.deepEqual(taskEdit(said, []), edit, said);
  assert.equal(taskEdit('read the task pajama', []), null, 'a task by name is for Jev');
});

test('an edit that names another task is left for Jev to find', () => {
  for (const said of [
    'add a comment to car wash saying the car is clean',
    'add a description to the railway task: carry ID',
    'change the description of car wash to use the foam',
    'rename car wash to wash the car',
    'add a subtask to car wash: buy soap',
  ]) assert.equal(taskEdit(said, []), null, said);
  assert.deepEqual(taskEdit('rename it to wash the car', []), { kind: 'rename', title: 'Wash the car' });
  assert.deepEqual(taskEdit('add a subtask to call the bank', []), { kind: 'subtasks', titles: ['Call the bank'] });
  assert.deepEqual(taskEdit('add a comment on it saying done', []), { kind: 'comment', text: 'Done' });
  for (const said of ['add a comment to car wash saying hi', 'Add a description Segovia one day', "let's add subtasks to the trip"])
    assert.equal(isTaskEditPhrase(said), true, said);
  assert.equal(isTaskEditPhrase('add buy milk'), false);
});

test('priority and repeat said anywhere in an instruction', () => {
  assert.equal(priorityIn('mark car wash as high priority'), 200);
  assert.equal(priorityIn('make the dentist task urgent'), 100);
  assert.equal(priorityIn('set car wash to priority 4'), 400);
  assert.equal(priorityIn('call the dentist'), null);
  assert.equal(frequencyIn('make car wash repeat every week'), 'weekly');
  assert.equal(frequencyIn('stop car wash from repeating'), null);
  assert.equal(frequencyIn('open car wash'), undefined);
});

test('a whole project, by name or as the one on screen', () => {
  const projects = [...context.projects, { id: 'p-goa', name: 'Vacation in goa' }];
  const goa = { id: 'p-goa', name: 'Vacation in goa' };
  assert.deepEqual(projectEdit('Delete the project vacation in Goa', projects), { kind: 'deleteProject', project: goa, name: 'vacation in Goa' });
  assert.deepEqual(projectEdit('delete the vacation in goa project', projects)?.project, goa);
  assert.deepEqual(projectEdit('delete this project', projects, goa), { kind: 'deleteProject', project: goa, name: 'Vacation in goa' });
  assert.deepEqual(projectEdit('Delete a project', projects), { kind: 'deleteProject', project: null, name: '' });
  assert.deepEqual(projectEdit('delete the project moon base', projects), { kind: 'deleteProject', project: null, name: 'moon base' });
  assert.deepEqual(projectEdit('archive vacation in goa', projects)?.kind, 'archiveProject');
  assert.deepEqual(projectEdit('archive vacation in goa', projects)?.project, goa);
  assert.deepEqual(projectEdit('rename the project vacation in goa to Goa trip', projects), { kind: 'renameProject', project: goa, name: 'vacation in goa', to: 'Goa trip' });
  assert.deepEqual(projectEdit('rename this project to Goa 2026', projects, goa), { kind: 'renameProject', project: goa, name: 'Vacation in goa', to: 'Goa 2026' });
  for (const said of ['delete this task', 'open projects', 'rename it to Goa', 'delete buy milk'])
    assert.equal(projectEdit(said, projects, goa), null, said);
});

test('a spoken answer to a choice', () => {
  const labels = ['Delete “Vacation in goa”', 'Archive it instead'];
  assert.equal(choiceBySaying(labels, 'Yes.'), 0);
  assert.equal(choiceBySaying(labels, 'archive it'), 1);
  assert.equal(choiceBySaying(labels, 'delete'), 0);
  assert.equal(choiceBySaying(labels, 'open projects'), null);
  assert.equal(choiceBySaying(labels, 'delete the whole thing right now'), null);
});

test('"archive it" on a project screen is that project', () => {
  const goa = { id: 'p-goa', name: 'Vacation in goa' };
  assert.deepEqual(projectEdit('archive it', [goa], goa), { kind: 'archiveProject', project: goa, name: 'Vacation in goa' });
  assert.deepEqual(projectEdit('archive it', [goa]), { kind: 'archiveProject', project: null, name: '' });
});

test('"second mile" is the second milestone, as speech recognition cuts it', () => {
  const onScreen = [
    { kind: 'milestone', id: 'm1', title: 'M9: iPad' },
    { kind: 'milestone', id: 'm2', title: 'M10: Journal' },
  ] as const;
  assert.deepEqual(resolveLocalCommand('Open second Mile', { ...context, onScreen }), open('milestone', 'm2', 'M10: Journal'), 'said to Fast AI on 2026-09-26');
  assert.deepEqual(ordinalReference('the first mile'), { position: 1, kind: 'milestone' });
});

test('list questions the phone reads without a model', () => {
  for (const [said, list] of [
    ['which tasks are due this week', 'week'], // said to Fast AI on 2026-09-26
    ['which tasks are overdue', 'overdue'], // said to Fast AI on 2026-09-26
    ['how many tasks are overdue', 'overdue'], // said to Fast AI on 2026-09-26
    ['How many task do I have in inbox?', 'inbox'], // said to Fast AI on 2026-09-26
    ["What's overdue?", 'overdue'],
    ['Can you tell me what is due tomorrow please', 'tomorrow'],
    ["what's due this week", 'week'],
    ['what is due in the next seven days', 'week'],
    ["what's in my inbox", 'inbox'],
    ['what do I have in the inbox', 'inbox'],
    ['what tasks do I have due this week', 'week'],
    ['which of my tasks are due today', 'today'],
    ['how many tasks are due today', 'today'],
    ['how many are due tomorrow', 'tomorrow'],
    ['how many things are there in my inbox', 'inbox'],
    ['how many overdue tasks do I have', 'overdue'],
    ['show me my overdue tasks', 'overdue'],
    ['what are my overdue tasks', 'overdue'],
    ['show the tasks due tomorrow', 'tomorrow'],
    ["show me what's due this week", 'week'],
    ['list the tasks that are past due', 'overdue'],
    ['show me the tasks in my inbox', 'inbox'],
    ['what is overdue right now', 'overdue'],
  ] as const) {
    assert.equal(listQuestion(said), list, said);
    assert.equal(resolveLocalCommand(said, context), null, `not a place: ${said}`);
    assert.equal(addedTaskWords(said), null, `not a new task: ${said}`);
    assert.equal(taskEdit(said, context.projects), null, `not an edit: ${said}`);
  }
});

test('anything narrower or other than a list question is left alone', () => {
  for (const said of [
    "what's due",
    'due this week', // sets the open task's date
    'make it due today',
    "what's due next week",
    "what's due on Friday",
    "what's due this week in Lucidity",
    'how many tasks are overdue in the Finance project',
    "what's due today or tomorrow",
    'which are overdue',
    'which of these are overdue',
    'how many emails are in my inbox',
    'how many tasks did I finish today',
    'how many comments are on it',
    "what's in it",
    "what's in the project",
    'why are my tasks overdue',
    'complete the overdue tasks',
    'move what is overdue to tomorrow',
    'delete everything in my inbox',
    'open the overdue task',
    'add chase what is overdue',
    'show me my inbox', // a place
    "what's overdue about the rent",
  ]) assert.equal(listQuestion(said), null, said);
});

test('places come before list questions, so Today still opens', () => {
  for (const said of ["What's due today?", 'what is due today', "show me what's due today"])
    assert.deepEqual(resolveLocalCommand(said, context), go('today'), said);
});

test('a list question followed by more is answered first, and the rest waits its turn', () => {
  assert.deepEqual(planListQuestion("what's overdue and open projects"), { list: 'overdue', text: "what's overdue", rest: ['open projects'] });
  assert.equal(planListQuestion('open projects and show my overdue tasks'), null);
  assert.equal(planListQuestion("what's overdue and open projects", true), null);
});

test('a keyword search is read on the phone, in the words said', () => {
  const search = (query: string) => ({ kind: 'search_tasks', query });
  for (const [said, query] of [
    ['Show the task that has SST in it', 'SST'], // said to Fast AI on 2026-10-25
    ['Show the task that has SSD in it', 'SSD'], // said to Fast AI on 2026-10-25
    ['show me the tasks that have SSD in them.', 'SSD'],
    ['Can you show me the task that has Vande Bharat in it, please?', 'Vande Bharat'],
    ['show me the tasks that have node.js in them', 'node.js'],
    ['show the task that has log in in it', 'log in'],
    ['show me the task that has “invoice” in it', 'invoice'],
    ['show me the task that has Lucidity in it', 'Lucidity'], // a project's name is still just a word
  ] as const) {
    assert.deepEqual(resolveLocalCommand(said, context), search(query), said);
    assert.equal(taskEdit(said, context.projects), null, `not an edit: ${said}`);
    assert.equal(listQuestion(said), null, `not a list: ${said}`);
  }
  assert.deepEqual(planLocally('Show the task that has SST in it', context), { step: search('SST'), rest: [] });
  assert.equal(describeLocalStep({ kind: 'search_tasks', query: 'SST' }), 'Searching tasks for “SST”.');
});

test('a description of a task, or any other instruction, is not a keyword search', () => {
  for (const said of [
    'Show me the SST task', // one particular task, perhaps
    'show me the task that has SST',
    'find the task that has SST in it',
    'open the task that has SST in it',
    'delete the task that has SST in it',
    'complete the tasks that have SST in them',
    'show me the task that has comments in it',
    'show the tasks that have subtasks in them',
    'show me the task that has a due date in it',
    'show the tasks that have no date in them',
    'show the task that has the most subtasks in it',
    'show the tasks that have high priority in them',
    'show the task that has something about the rent in it',
    'show the tasks that have to be done before the end of the month in them',
    'show me the task that has it in it',
  ]) {
    assert.equal(taskSearchWords(said), null, said);
    assert.equal(resolveLocalCommand(said, context), null, said);
  }
});

test('a search never leads on to a change, and can follow another step', () => {
  assert.equal(planLocally('show the task that has SST in it and mark it done', context), null);
  assert.deepEqual(planLocally('open projects and show the task that has SST in it', context), {
    step: go('projects'), rest: ['show the task that has SST in it'],
  });
});

