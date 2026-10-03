import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AskRequestSchema, GoalSchema, type GoalCheck, type GoalLink } from '@lucidity/shared';
import { goalDiscussion } from './goalDiscussion';

const id = '01900000-0000-7000-8000-000000000071';
const goal = GoalSchema.parse({
  id,
  title: 'Launch Lucidity',
  revision: 1,
  timeframe: {
    start: '2026-10-01',
    end: '2026-10-31',
    precision: 'month',
    timeZone: 'Asia/Kolkata',
  },
  createdAt: '2026-10-01T12:00:00Z',
  updatedAt: '2026-10-03T12:00:00Z',
});
const check: GoalCheck = {
  key: 'daily:2026-10-03',
  cadence: 'daily',
  start: '2026-09-27',
  end: '2026-10-03',
  checkedAt: '2026-10-03T12:00:00Z',
  signal: 'moving',
  summary: 'The launch task started.',
  timeframe: { ...goal.timeframe, end: '2026-10-30' },
  references: [{ kind: 'task', id }],
  evidence: [
    {
      key: 'opaque-event-key'.repeat(2000),
      reference: { kind: 'task', id },
      at: '2026-10-03T11:00:00Z',
      kind: 'task_started',
      title: 'Prepare release',
      available: true,
    },
  ],
};

test('discussion fits the actual chat contract without copying large event keys', () => {
  const discussion = goalDiscussion(goal, check, []);
  assert.ok(
    AskRequestSchema.safeParse({
      kind: 'ask',
      id,
      prompt: `${discussion.context}\n\n${discussion.prompt}`,
    }).success,
  );
  const context = JSON.parse(discussion.context);
  assert.deepEqual(context.review.timeframe, check.timeframe);
  assert.deepEqual(context.goal.timeframe, goal.timeframe);
  assert.equal(context.review.start, check.start);
  assert.equal(context.evidence[0].kind, 'task_started');
  assert.deepEqual(context.evidence[0].reference, check.references[0]);
  assert.equal(context.evidence[0].key, undefined);
  assert.match(context.instruction, /not approval/);
});

test('large escaped reviews retain coverage and source availability within the transport limit', () => {
  const large = {
    ...check,
    summary: '\u0000'.repeat(10_000),
    evidence: Array.from({ length: 2000 }, (_, index) => ({
      ...check.evidence[0]!,
      at: index ? '2026-10-02T11:00:00Z' : '2026-10-03T11:00:00Z',
      title: '\u0000'.repeat(2000),
      available: index !== 0,
    })),
  };
  const links: GoalLink[] = Array.from({ length: 500 }, () => ({
    kind: 'task',
    id,
    source: 'ai',
    reason: 'Related to launch',
    state: 'active',
    title: 'Launch',
    available: true,
    updatedAt: check.checkedAt,
  }));
  const before = JSON.stringify(large);
  const discussion = goalDiscussion({ ...goal, title: '\u0000'.repeat(240) }, large, links);
  assert.ok(
    AskRequestSchema.safeParse({
      kind: 'ask',
      id,
      prompt: `${discussion.context}\n\n${discussion.prompt}`,
    }).success,
  );
  const context = JSON.parse(discussion.context);
  assert.equal(context.coverage.evidenceTotal, 2000);
  assert.equal(context.coverage.evidenceIncluded, context.evidence.length);
  assert.equal(context.coverage.linksTotal, 500);
  assert.equal(context.coverage.linksIncluded, context.links.length);
  assert.ok(context.evidence.length > 0 && context.evidence.length < 2000);
  assert.equal(context.evidence[0].available, false);
  assert.equal(JSON.stringify(large), before);
});

test('rejected links stay out of the discussion context', () => {
  const link: GoalLink = {
    kind: 'habit',
    id,
    source: 'manual',
    reason: 'Unrelated',
    state: 'rejected',
    title: 'Gym',
    available: true,
    updatedAt: check.checkedAt,
  };
  const context = JSON.parse(goalDiscussion(goal, { ...check, evidence: [] }, [link]).context);
  assert.deepEqual(context.links, []);
  assert.equal(context.coverage.linksTotal, 0);
  assert.equal(context.coverage.evidenceTotal, 0);
});
