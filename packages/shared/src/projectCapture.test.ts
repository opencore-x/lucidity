import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProjectCreationPlanSchema,
  projectInputNeedsPlanning,
  literalProjectPlan,
} from './projectCapture.js';

test('the vacation request and command-shaped input never take the literal project path', () => {
  for (const text of [
    'Create a new project in opencore let’s call it vacation\nThen add some tasks for packing for Goa. You can use sub tasks as well for the listing and more. We go in December 1st',
    'Create vacation in opencore',
    'Please create a project',
    'Vacation. Add packing tasks.',
    'Vacation\nPacking for Goa',
    'Vacation with subtasks',
    'Can you plan my holiday?',
    'Vacation in opencore',
  ])
    assert.equal(projectInputNeedsPlanning(text), true, text);
  for (const name of [
    'vacation',
    'Goa packing',
    'Website redesign',
    'R&D',
    '旅行',
  ])
    assert.equal(projectInputNeedsPlanning(name), false, name);
});

test('plans reject missing names, invalid dates, and unbounded task expansion', () => {
  const plan = literalProjectPlan('vacation', null);
  assert.equal(
    ProjectCreationPlanSchema.safeParse({ ...plan, name: '  ' }).success,
    false,
  );
  const task = {
    title: 'Pack',
    description: null,
    dueDate: null,
    subtasks: [],
  };
  assert.equal(
    ProjectCreationPlanSchema.safeParse({
      ...plan,
      tasks: [{ ...task, dueDate: 'December 1' }],
    }).success,
    false,
  );
  assert.equal(
    ProjectCreationPlanSchema.safeParse({
      ...plan,
      tasks: Array(31).fill(task),
    }).success,
    false,
  );
  assert.equal(
    ProjectCreationPlanSchema.safeParse({
      ...plan,
      tasks: Array(10).fill({ ...task, subtasks: Array(20).fill(task) }),
    }).success,
    false,
  );
});
