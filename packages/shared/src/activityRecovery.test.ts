import test from 'node:test';
import assert from 'node:assert/strict';
import { activityRecoveryView, ActivityRecoverySchema, type ActivityRecovery } from './activityRecovery.js';
import { ConversationOverviewStateSchema } from './workspaces.js';

const now = Date.parse('2026-11-13T00:00:00Z');
const recovery: ActivityRecovery = { id: 'repair', problem: 'source_validation', phase: 'waiting', attempts: 1,
  updatedAt: new Date(now).toISOString(), nextAttemptAt: new Date(now + 15_000).toISOString(), retryAfter: new Date(now + 60_000).toISOString() };

test('older states remain valid and unknown causes do not become provider outages', () => {
  assert.equal(ConversationOverviewStateSchema.safeParse({ status: 'error' }).success, true);
  const view = activityRecoveryView({ status: 'error' });
  assert.doesNotMatch(view.notice!, /provider/);
  assert.equal(view.canRetry, true);
  assert.equal(view.refreshAfter, false);
});

test('validation recovery is described accurately and requires no user retry', () => {
  for (const problem of ['response_format', 'source_validation'] as const) {
    const view = activityRecoveryView({ status: 'error', overview: {}, recovery: { ...recovery, problem } }, now);
    assert.match(view.notice!, /retry/);
    assert.doesNotMatch(view.notice!, /Doctor/);
    assert.match(view.notice!, /Showing the last saved version/);
    assert.doesNotMatch(view.notice!, /provider|Sign in/);
    assert.equal(view.canRetry, false);
    assert.equal(view.refreshAfter, 3000);
  }
});

test('ready and empty states stop reads, and active retries keep reporting progress', () => {
  assert.equal(activityRecoveryView({ status: 'ready', recovery }).refreshAfter, false);
  assert.equal(activityRecoveryView({ status: 'empty' }).refreshAfter, false);
  const view = activityRecoveryView({ status: 'updating', recovery: { ...recovery, phase: 'retrying' } });
  assert.match(view.notice!, /retrying/);
  assert.equal(view.canRetry, false);
  assert.equal(view.refreshAfter, 3000);
});

test('paused recovery refreshes once at the retry cooldown, then stops', () => {
  const state = { status: 'error', recovery: { ...recovery, phase: 'paused' as const } };
  const early = activityRecoveryView(state, now);
  assert.equal(early.canRetry, false);
  assert.equal(early.refreshAfter, 60_000);
  const ready = activityRecoveryView(state, now + 60_000);
  assert.equal(ready.canRetry, true);
  assert.equal(ready.refreshAfter, false);
});

test('auth and allowance messages request only the appropriate action', () => {
  const auth = activityRecoveryView({ status: 'error', recovery: { ...recovery, problem: 'provider_auth', phase: 'needs_action' } });
  assert.match(auth.notice!, /Sign in/);
  const limit = activityRecoveryView({ status: 'error', recovery: { ...recovery, problem: 'provider_limit', phase: 'paused' } });
  assert.match(limit.notice!, /usage limit/);
  assert.doesNotMatch(limit.notice!, /Sign in/);
  assert.doesNotMatch(auth.notice!, /last saved version/, 'no nonexistent summary claim');
});

test('diagnostic protocol strips arbitrary provider details', () => {
  const parsed = ActivityRecoverySchema.parse({ ...recovery, error: 'SECRET', prompt: 'SECRET', response: 'SECRET' });
  assert.doesNotMatch(JSON.stringify(parsed), /SECRET/);
});


test('unknown failures distinguish saved summaries from first generation without claiming a diagnosis', () => {
  for (const detail of [undefined, { ...recovery, problem: 'unknown' as const, phase: 'paused' as const }]) {
    const saved = activityRecoveryView({ status: 'error', overview: {}, recovery: detail }, now);
    assert.equal(saved.notice, 'Couldn’t update the summary. Showing the last saved version.');
    const empty = activityRecoveryView({ status: 'error', recovery: detail }, now);
    assert.equal(empty.notice, 'Couldn’t create the summary.');
  }
});
