import assert from 'node:assert/strict';
import test from 'node:test';
import type { Comment, TaskEvent } from '@lucidity/shared';
import { activityActorLabel, activityChangeLabel, activitySummary, taskTimeline } from './taskActivity';

const event = {
  id: 'same-id', actorKind: 'human', actorHandle: 'alex', type: 'updated',
  changes: [{ field: 'description', from: 'Private earlier description', to: 'New description' }],
  createdAt: new Date('2026-09-26T10:00:00Z'),
} as TaskEvent;

test('timeline merges chronological pages, deduplicates events and keeps comments with matching IDs', () => {
  const comment = { id: event.id, createdAt: new Date('2026-09-26T11:00:00Z') } as Comment;
  const earlier = { ...event, id: 'earlier', createdAt: new Date('2026-09-25T10:00:00Z') };
  assert.deepEqual(taskTimeline([comment], [event, earlier, event]).map((row) => row.id),
    ['event:earlier', 'event:same-id', 'comment:same-id']);
});

test('activity is concise and never includes description contents', () => {
  assert.equal(activitySummary(event), 'edited the description');
  assert.equal(activitySummary({ ...event, type: 'created' }), 'created this task');
  assert.equal(activitySummary({ ...event, changes: [...event.changes,
    { field: 'dueDate', from: null, to: '2026-09-28T00:00:00Z' }] }), 'updated description, due date');
  assert.equal(activityChangeLabel({ field: 'title', from: 'Old', to: 'A'.repeat(120) }),
    `changed the title to “${'A'.repeat(89)}…”`);
});

test('completion, reopening, removal and dates describe the actual transition', () => {
  assert.equal(activityChangeLabel({ field: 'status', from: 'pending', to: 'completed' }), 'completed this task');
  assert.equal(activityChangeLabel({ field: 'status', from: 'completed', to: 'in_progress' }), 'reopened this task (in progress)');
  assert.equal(activityChangeLabel({ field: 'reminderAt', from: '2026-09-28', to: null }), 'removed the reminder');
  assert.equal(activityChangeLabel({ field: 'recurringFrequency', from: 'yearly', to: null }), 'stopped repeating');
  const change = { field: 'dueDate', from: '2026-09-28T12:00:00Z', to: '2026-09-29T12:00:00Z' } as const;
  assert.match(activityChangeLabel(change, 'en-US'), /^changed the due date: .+ → .+$/);
});

test('agent identity separates the authenticated person from model and host', () => {
  assert.equal(activityActorLabel(event), '@alex');
  assert.equal(activityActorLabel({ ...event, actorKind: 'agent', agentProvider: 'codex',
    agentModel: 'GPT-6 Astra', agentClient: 'Conductor' }), '@alex via GPT-6 Astra (Conductor)');
  assert.equal(activityActorLabel({ ...event, actorKind: 'agent', agentClient: 'Conductor' }), '@alex via AI (Conductor)');
  assert.equal(activityActorLabel({ ...event, actorKind: 'unknown' }), 'Unknown actor');
  assert.equal(activityActorLabel({ ...event, actorKind: 'system' }), 'Lucidity');
});
