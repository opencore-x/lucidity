import {
  shiftStudioDate,
  studioLocalDate,
  type HabitColor,
  type HabitIcon,
  type HabitHistory,
  type StudioHabit,
} from './cardStudio.js';

export const HABIT_ICONS: Record<HabitIcon, string> = {
  check: 'Checkmark',
  book: 'Book',
  guitar: 'Guitar',
  dumbbell: 'Weights',
  walk: 'Walking',
  water: 'Water',
  leaf: 'Leaf',
  heart: 'Heart',
  moon: 'Moon',
  pencil: 'Pencil',
  code: 'Code',
  music: 'Music',
};

/** Colours are tokens, not arbitrary styles. Each has a readable light/dark treatment. */
export const HABIT_COLORS: Record<
  HabitColor,
  {
    label: string;
    light: string;
    dark: string;
    lightSurface: string;
    darkSurface: string;
  }
> = {
  green: {
    label: 'Green',
    light: '#3E7C56',
    dark: '#8DD5A5',
    lightSurface: '#E8F0E7',
    darkSurface: '#25392C',
  },
  amber: {
    label: 'Amber',
    light: '#996019',
    dark: '#E8BC75',
    lightSurface: '#F0E6D2',
    darkSurface: '#3C3020',
  },
  berry: {
    label: 'Berry',
    light: '#A34470',
    dark: '#E7A4C4',
    lightSurface: '#F5E7ED',
    darkSurface: '#3D2935',
  },
  blue: {
    label: 'Blue',
    light: '#356F9C',
    dark: '#8AC6EE',
    lightSurface: '#E5EFF6',
    darkSurface: '#233744',
  },
  coral: {
    label: 'Coral',
    light: '#B04D37',
    dark: '#F2AD96',
    lightSurface: '#F6E7DF',
    darkSurface: '#402D27',
  },
  teal: {
    label: 'Teal',
    light: '#277C79',
    dark: '#84D5CD',
    lightSurface: '#E2F0EC',
    darkSurface: '#233C38',
  },
};

/** 91 recent days cover all thirteen calendar weeks and the existing 90-day editor. */
export function buildHabitHistory(dates: readonly string[], today: string): HabitHistory {
  const windowStart = shiftStudioDate(today, -90);
  const days = [...new Set(dates)].filter((day) => day <= today).sort();
  const before = days.filter((day) => day < windowStart);
  let longestBefore = 0;
  let streak = 0;
  let previous: string | undefined;
  for (const day of before) {
    streak = previous && shiftStudioDate(previous, 1) === day ? streak + 1 : 1;
    longestBefore = Math.max(longestBefore, streak);
    previous = day;
  }
  return {
    windowStart,
    firstDayBefore: before[0] ?? null,
    totalBefore: before.length,
    longestBefore,
    streakBefore: previous === shiftStudioDate(windowStart, -1) ? streak : 0,
    days: days.filter((day) => day >= windowStart),
  };
}

export function habitContributionSummary(habit: StudioHabit, today: string, timeZone: string) {
  if (!habit.history) return null;
  const history = habit.history;
  const days = [...new Set(history.days)].filter((day) => day <= today).sort();
  const created = studioLocalDate(new Date(habit.createdAt), timeZone);
  // Daily rhythm permits backdating. Honour those real check-ins rather than hide them.
  const start = [created, history.firstDayBefore ?? today, days[0] ?? today, today].sort()[0]!;
  let streak = history.streakBefore;
  let longest = history.longestBefore;
  let previous = shiftStudioDate(history.windowStart, -1);
  for (const day of days) {
    streak = shiftStudioDate(previous, 1) === day ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    previous = day;
  }
  const eligibleDays =
    Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86_400_000) +
    1;
  const total = history.totalBefore + days.length;
  return {
    start,
    eligibleDays,
    total,
    longest,
    completion: Math.round((100 * total) / eligibleDays),
  };
}

export type HabitCellState = 'logged' | 'unlogged' | 'unavailable';
export function habitContributionWeeks(days: readonly string[], today: string, start: string) {
  const weekday = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const first = shiftStudioDate(today, -weekday - 84);
  const logged = new Set(days);
  return Array.from({ length: 13 }, (_, week) =>
    Array.from({ length: 7 }, (_, row) => {
      const day = shiftStudioDate(first, week * 7 + row);
      const state: HabitCellState =
        day < start || day > today ? 'unavailable' : logged.has(day) ? 'logged' : 'unlogged';
      return { day, state, today: day === today };
    })
  );
}
