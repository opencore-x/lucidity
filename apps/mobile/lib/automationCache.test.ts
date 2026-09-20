import test from 'node:test';
import assert from 'node:assert/strict';
import { AutomationRunSchema, AutomationSnapshotSchema } from '@lucidity/shared';
import { mergeAutomationSnapshot } from './automationCache';

const run = (id: string) =>
  AutomationRunSchema.parse({
    id,
    jobId: 'job',
    jobName: 'Designer',
    stage: 'taste',
    status: 'needs_review',
    trigger: 'manual',
    startedAt: '2026-09-20T10:00:00.000Z',
    summary: 'Full saved summary',
    tasteDraft: 'Draft',
    guidance: { taste: 'Original', design: '4:3' },
  });
const snapshot = (ids: string[], nextBefore?: string) =>
  AutomationSnapshotSchema.parse({
    runs: ids.map(run),
    jobs: [],
    scheduledWork: true,
    connections: { figma: true, pinterest: false },
    nextBefore,
  });

test('polling retains full run output and the furthest history cursor', () => {
  const previous = snapshot(['3', '2', '1'], '1');
  const polled = snapshot(['3', '2'], '2');
  polled.runs[0] = {
    ...polled.runs[0]!,
    summary: 'Full',
    guidance: undefined,
    tasteDraft: undefined,
  };
  const merged = mergeAutomationSnapshot(previous, polled, 'latest');
  assert.equal(merged.runs[0]?.summary, 'Full saved summary');
  assert.equal(merged.runs[0]?.tasteDraft, 'Draft');
  assert.equal(merged.runs[0]?.guidance?.taste, 'Original');
  assert.equal(merged.nextBefore, '1');
});

test('opening an older run retains it in a full cache; a first detail read does not disable pagination', () => {
  const previous = snapshot(
    Array.from({ length: 100 }, (_, i) => `run-${String(i).padStart(3, '0')}`),
    'run-000'
  );
  const detail = snapshot(['old']);
  const merged = mergeAutomationSnapshot(previous, detail, 'detail');
  assert.equal(merged.runs.length, 100);
  assert.ok(merged.runs.some((run) => run.id === 'old'));
  assert.equal(merged.nextBefore, 'run-000');
  const firstDetail = mergeAutomationSnapshot(null, detail, 'detail');
  assert.equal(mergeAutomationSnapshot(firstDetail, previous, 'latest').nextBefore, 'run-000');
});
