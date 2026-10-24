import test from 'node:test';
import assert from 'node:assert/strict';
import type { LucidFollowup } from '@lucidity/shared';
import { followupDraft } from './followupView';
test('editing a reminder retains its original timezone after the device travels', () => {
  const row = {
    revision: 3,
    source: null,
    kind: 'reminder',
    text: 'Review',
    condition: { kind: 'none' },
    scheduledAt: '2030-01-10T00:00:00Z',
    timeZone: 'Asia/Kolkata',
  } as LucidFollowup;
  const draft = followupDraft(row, 'America/New_York');
  assert.equal(draft.localDate, '2030-01-10');
  assert.equal(draft.localTime, '05:30');
  assert.equal(draft.timeZone, 'Asia/Kolkata');
  assert.equal(draft.revision, 3);
});
test('missing time and conditional details remain unset for explicit confirmation', () => {
  const row = {
    revision: 0,
    source: null,
    kind: 'reminder',
    text: null,
    condition: null,
    scheduledAt: null,
    timeZone: null,
  } as LucidFollowup;
  const draft = followupDraft(row, 'America/New_York');
  assert.equal(draft.localTime, '');
  assert.equal(draft.localDate, '');
  assert.equal(draft.condition, null);
  assert.equal(draft.timeZone, 'America/New_York');
});
test('a saved instant displays the correct clock on either side of a daylight-saving change', () => {
  for (const [scheduledAt, clock] of [
    ['2030-03-10T06:30:00Z', '01:30'],
    ['2030-03-10T07:30:00Z', '03:30'],
  ]) {
    const draft = followupDraft(
      {
        revision: 0,
        kind: 'reminder',
        scheduledAt,
        timeZone: 'America/New_York',
      } as LucidFollowup,
      'UTC',
    );
    assert.equal(draft.localTime, clock);
  }
});
