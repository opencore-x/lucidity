import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeInstruction, proposeClauses } from './commandText.js';

test('instructions are split only where a new command verb starts', () => {
  assert.deepEqual(
    proposeClauses('Go to projects, go to tasks, go to milestones and show me the first task here.'),
    ['Go to projects', 'go to tasks', 'go to milestones', 'show me the first task here'],
  );
  assert.deepEqual(proposeClauses('buy bread and milk'), []);
  assert.deepEqual(proposeClauses('add milk and then add eggs'), ['add milk', 'add eggs']);
  assert.equal(normalizeInstruction('Hey Jev, can you please open projects?'), 'open projects');
});
