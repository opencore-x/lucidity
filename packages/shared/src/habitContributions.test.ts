import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStudioCommand,
  CardPreferencesSchema,
  changeCardPreferences,
  DEFAULT_CARD_PREFERENCES,
  HabitSchema,
  HabitInputSchema,
  shiftStudioDate,
  type StudioHabit,
  type StudioSnapshot,
} from './cardStudio.js';
import {
  buildHabitHistory,
  habitContributionSummary,
  habitContributionWeeks,
} from './habitContributions.js';

const id = '01900000-0000-7000-8000-000000000001';
function habit(
  days: string[],
  today = '2026-09-20',
  created = '2026-01-01T12:00:00Z'
): StudioHabit {
  return {
    id,
    name: 'Read',
    goal: '',
    archived: false,
    color: 'amber',
    createdAt: created,
    updatedAt: created,
    days: days.filter((day) => day >= shiftStudioDate(today, -89) && day <= today),
    history: buildHabitHistory(days, today),
  };
}
test('lifetime count and longest streak survive the 91-day response boundary, including undo', () => {
  const today = '2026-09-20';
  const from = shiftStudioDate(today, -90);
  const dates = Array.from({ length: 105 }, (_, i) => shiftStudioDate(from, i - 14));
  const h = habit([...dates, dates[0]!, shiftStudioDate(today, 1)]);
  assert.equal(h.history!.days.length, 91);
  assert.equal(h.history!.totalBefore, 14);
  assert.equal(h.days.length, 90);
  assert.equal(habitContributionSummary(h, today, 'UTC')!.total, 105);
  assert.equal(habitContributionSummary(h, today, 'UTC')!.longest, 105);
  const snapshot: StudioSnapshot = {
    revision: 0,
    preferences: DEFAULT_CARD_PREFERENCES,
    habits: [h],
    focus: { active: null, history: [] },
    today,
    refreshedAt: today + 'T12:00:00Z',
  };
  const command = {
    type: 'check-in' as const,
    habitId: id,
    day: shiftStudioDate(from, 1),
    checked: false,
    timeZone: 'UTC',
  };
  const result = applyStudioCommand(snapshot, command);
  const stats = habitContributionSummary(result.habits[0]!, today, 'UTC')!;
  assert.equal(stats.total, 104);
  assert.equal(stats.longest, 89);
  assert.deepEqual(
    applyStudioCommand(result, command),
    result,
    'desired-value retries are idempotent'
  );
  assert.equal(habitContributionSummary(h, today, 'UTC')!.total, 105, 'original stays unchanged');
});
test('prefix streak is broken by a gap and a fresh habit has one eligible day and no invented history', () => {
  const today = '2026-09-20';
  const from = shiftStudioDate(today, -90);
  const h = habit(
    [
      shiftStudioDate(from, -2),
      shiftStudioDate(from, -1),
      shiftStudioDate(from, 1),
      shiftStudioDate(from, 2),
    ],
    today
  );
  assert.equal(habitContributionSummary(h, today, 'UTC')!.longest, 2);
  assert.deepEqual(habitContributionSummary(habit([], today, today + 'T12:00:00Z'), today, 'UTC'), {
    start: today,
    total: 0,
    longest: 0,
    completion: 0,
    eligibleDays: 1,
  });
});
test('creation follows the local calendar across DST; legacy backdated check-ins remain counted', () => {
  const h = habit(['2026-03-08', '2026-03-09'], '2026-03-09', '2026-03-09T02:00:00Z');
  assert.deepEqual(habitContributionSummary(h, '2026-03-09', 'America/New_York'), {
    start: '2026-03-08',
    eligibleDays: 2,
    total: 2,
    longest: 2,
    completion: 100,
  });
  const leap = habit(
    ['2024-02-28', '2024-02-29', '2024-03-01'],
    '2024-03-01',
    '2024-02-28T12:00:00Z'
  );
  assert.equal(habitContributionSummary(leap, '2024-03-01', 'UTC')!.longest, 3);
  assert.equal(habitContributionSummary(leap, '2024-03-01', 'UTC')!.eligibleDays, 3);
  assert.equal(
    habitContributionSummary(
      habit(['2025-12-31', '2026-01-01'], '2026-01-01'),
      '2026-01-01',
      'UTC'
    )!.completion,
    100
  );
});
test('13 week grid is Monday-first, marks today, and distinguishes unlogged and unavailable', () => {
  const weeks = habitContributionWeeks(['2026-09-20', '2026-09-21'], '2026-09-21', '2026-09-19');
  assert.equal(weeks.length, 13);
  assert.ok(weeks.every((week) => week.length === 7));
  assert.equal(weeks[12]![0]!.day, '2026-09-21');
  assert.equal(weeks[12]![0]!.today, true);
  assert.equal(weeks[12]![0]!.state, 'logged');
  assert.equal(weeks[12]![1]!.state, 'unavailable');
  assert.equal(weeks[11]![5]!.state, 'unlogged');
  assert.equal(weeks[11]![4]!.state, 'unavailable');
  assert.equal(habitContributionWeeks([], '2026-01-01', '2025-01-01')[12]![0]!.day, '2025-12-29');
});
test('old caches still parse; missing full history is unknown, and both habit cards stay independent', () => {
  const { history: _history, color: _color, ...old } = habit([]);
  assert.ok(HabitSchema.safeParse(old).success);
  assert.equal(habitContributionSummary(old, '2026-09-20', 'UTC'), null);
  const { 'habit-contributions': _style, ...oldStyles } = DEFAULT_CARD_PREFERENCES.styles;
  const prefs = CardPreferencesSchema.parse({
    ...DEFAULT_CARD_PREFERENCES,
    styles: oldStyles,
  });
  assert.equal(prefs.styles['habit-contributions'], 'glance');
  const both = ['habits', 'habit-contributions'].reduce(
    (state, card) =>
      changeCardPreferences(state, {
        type: 'add',
        id: card as 'habits' | 'habit-contributions',
      }),
    prefs
  );
  const removed = changeCardPreferences(both, {
    type: 'remove',
    id: 'habit-contributions',
  });
  assert.ok(removed.order.includes('habits'));
  assert.equal(removed.styles.habits, 'act');
});

test('habit icons remain optional for older caches and inputs, and accept only supported symbols', () => {
  const old = HabitSchema.parse(habit([]));
  assert.equal(old.icon, undefined);
  assert.equal(HabitInputSchema.parse({ name: 'Read', icon: 'book' }).icon, 'book');
  assert.equal(HabitSchema.parse({ ...old, icon: 'guitar' }).icon, 'guitar');
  assert.equal(HabitInputSchema.safeParse({ name: 'Read', icon: '<svg />' }).success, false);
});
