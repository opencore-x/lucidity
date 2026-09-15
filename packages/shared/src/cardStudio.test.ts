import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeCardPreferences,
  DEFAULT_CARD_PREFERENCES,
  CardPreferencesSchema,
  focusElapsed,
  studioLocalDate,
  studioWeek,
  StudioDateSchema,
} from './cardStudio.js';

test('removing and restoring a card preserves its style and does not mutate defaults', () => {
  const added = changeCardPreferences(DEFAULT_CARD_PREFERENCES, { type: 'add', id: 'habits' });
  const styled = changeCardPreferences(added, { type: 'style', id: 'habits', style: 'glance' });
  const removed = changeCardPreferences(styled, { type: 'remove', id: 'habits' });
  const restored = changeCardPreferences(removed, { type: 'add', id: 'habits', index: 0 });
  assert.deepEqual(restored.order, ['habits', 'attention', 'today', 'github']);
  assert.equal(restored.styles.habits, 'glance');
  assert.deepEqual(DEFAULT_CARD_PREFERENCES.order, ['attention', 'today', 'github']);
  assert.deepEqual(changeCardPreferences(restored, { type: 'add', id: 'habits' }), restored);
});
test('moves are repeatable, dismissals bounded, and duplicate cards rejected', () => {
  const moved = changeCardPreferences(DEFAULT_CARD_PREFERENCES, {
    type: 'move',
    id: 'github',
    before: 'attention',
  });
  assert.deepEqual(moved.order, ['github', 'attention', 'today']);
  assert.deepEqual(
    changeCardPreferences(moved, { type: 'move', id: 'github', before: 'attention' }),
    moved
  );
  let prefs = moved;
  for (let i = 0; i < 105; i++)
    prefs = changeCardPreferences(prefs, { type: 'dismiss', key: String(i) });
  assert.equal(prefs.dismissed.length, 100);
  assert.equal(prefs.dismissed[0], '5');
  assert.equal(
    CardPreferencesSchema.safeParse({ ...moved, order: ['github', 'github'] }).success,
    false
  );
});
test('weekly boundaries follow local calendar across DST and year boundaries', () => {
  assert.equal(studioLocalDate(new Date('2026-01-04T20:00:00Z'), 'Asia/Kolkata'), '2026-01-05');
  assert.deepEqual(studioWeek('2026-01-05').days, [
    '2025-12-29',
    '2025-12-30',
    '2025-12-31',
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04',
  ]);
  assert.equal(studioWeek('2026-03-09').start, '2026-03-02');
  assert.equal(studioWeek('2026-03-09', -1).end, '2026-03-02');
  assert.equal(StudioDateSchema.safeParse('2026-02-30').success, false);
});
test('focus uses timestamps, clamps completion and freezes while paused', () => {
  const session = { durationSeconds: 1500, elapsedSeconds: 120, resumedAt: '2026-09-16T00:00:00Z' };
  assert.equal(focusElapsed(session, Date.parse('2026-09-16T00:03:00Z')), 300);
  assert.equal(focusElapsed(session, Date.parse('2026-09-16T01:00:00Z')), 1500);
  assert.equal(
    focusElapsed({ ...session, resumedAt: null }, Date.parse('2026-09-16T01:00:00Z')),
    120
  );
  assert.equal(focusElapsed(session, Date.parse('2026-09-15T23:59:00Z')), 120);
});
