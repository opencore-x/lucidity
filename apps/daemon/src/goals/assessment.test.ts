import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  GoalSchema,
  type GoalDetail,
  type GoalCandidate,
  type GoalEvidence,
} from '@lucidity/shared';
import { goalAssessmentInput } from './assessment.js';

test('large projects keep direct and dated sources within a disclosed prompt budget', () => {
  const at = '2026-10-03T10:00:00.000Z';
  const sources: GoalCandidate[] = Array.from({ length: 2000 }, () => ({
    kind: 'task',
    id: randomUUID(),
    title: 'A long task '.repeat(30),
    description: 'Long project history. '.repeat(500),
    updatedAt: at,
    status: 'in_progress',
    projectId: null,
  }));
  const direct = sources[1999]!;
  const dated = sources[1998]!;
  const evidence: GoalEvidence[] = Array.from({ length: 2000 }, (_, index) => ({
    key: `event:${index}`,
    reference: { kind: 'task', id: dated.id },
    at: new Date(Date.parse(at) - index * 1000).toISOString(),
    kind: 'task_started',
    title: dated.title,
    available: true,
  }));
  const detail: GoalDetail = {
    goal: GoalSchema.parse({
      id: randomUUID(),
      title: 'Launch Lucidity',
      revision: 1,
      timeframe: {
        start: '2026-10-01',
        end: '2026-10-31',
        precision: 'month',
        timeZone: 'UTC',
      },
      createdAt: at,
      updatedAt: at,
    }),
    links: [
      {
        kind: 'task',
        id: direct.id,
        title: direct.title,
        state: 'active',
        source: 'manual',
        reason: 'A launch blocker',
        available: true,
        updatedAt: at,
      },
    ],
    checks: [],
    actions: [],
  };
  const period = {
    cadence: 'daily' as const,
    key: 'daily:2026-10-03',
    start: '2026-10-03',
    end: '2026-10-03',
  };
  detail.checks = Array.from({ length: 30 }, (_, index) => ({
    ...period,
    key: `check:${index}`,
    checkedAt: at,
    signal: 'moving' as const,
    summary: 'Recorded progress. '.repeat(20),
    evidence,
    references: [],
    timeframe: detail.goal.timeframe,
  }));
  const input = goalAssessmentInput({
    detail,
    period,
    sources,
    evidence,
    complete: false,
  });
  assert.ok(JSON.stringify(input).length < 60_000);
  assert.equal(input.sources[0]?.id, direct.id);
  assert.equal(input.sources[1]?.id, dated.id);
  assert.ok(
    input.sources.every((source) => (source.description?.length ?? 0) <= 600),
  );
  assert.equal(input.evidence[0]?.key, 'event:0');
  assert.equal(input.coverage.sources.total, 2000);
  assert.equal(input.coverage.evidence.total, 2000);
  assert.equal(input.coverage.priorChecks.total, 30);
  assert.equal(input.coverage.sources.provided, input.sources.length);
  assert.ok(input.coverage.evidence.provided < input.coverage.evidence.total);
  assert.ok(input.priorChecks.every((check) => !('evidence' in check)));
  assert.equal(input.complete, false);
  assert.equal(detail.checks[0]?.evidence.length, 2000);
  assert.equal(
    sources[0]?.description?.length,
    'Long project history. '.repeat(500).length,
  );
});
