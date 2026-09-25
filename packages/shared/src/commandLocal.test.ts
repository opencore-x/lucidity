import assert from 'node:assert/strict';
import test from 'node:test';
import { describeLocalStep, planLocally, resolveLocalCommand, type LocalCommandContext } from './commandLocal.js';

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
