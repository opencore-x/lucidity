import { z } from 'zod';

export const CardIdSchema = z.enum([
  'attention',
  'today',
  'github',
  'habits',
  'habit-contributions',
  'focus',
  'weekly-review',
  'goals',
]);
export type CardId = z.infer<typeof CardIdSchema>;
export const CardStyleSchema = z.enum(['glance', 'act']);
export type CardStyle = z.infer<typeof CardStyleSchema>;
export const CARD_CATALOG: {
  id: CardId;
  name: string;
  description: string;
  source: string;
  styles: boolean;
}[] = [
  {
    id: 'goals',
    name: 'Goals',
    description: 'Something you want to achieve, with a timeframe and quiet checks from Lucid.',
    source: 'Linked tasks, projects, private notes and habits',
    styles: true,
  },
  {
    id: 'attention',
    name: 'Attention',
    description: 'A timely nudge from Lucid, with a next step you can take.',
    source: 'Lucid on your connected computer',
    styles: false,
  },
  {
    id: 'today',
    name: 'Today',
    description: 'Keep today’s tasks and overdue work in view.',
    source: 'Your Lucidity tasks',
    styles: false,
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Your contributions, one day at a time.',
    source: 'Your connected GitHub account',
    styles: false,
  },
  {
    id: 'habits',
    name: 'Daily rhythm',
    description: 'Small actions that add up. Set a habit and mark each day.',
    source: 'Your habit check-ins',
    styles: true,
  },
  {
    id: 'habit-contributions',
    name: 'Habit contributions',
    description: 'A card for each habit. See the days you showed up, then flip to make it yours.',
    source: 'Your habit check-ins, shared with Daily rhythm',
    styles: true,
  },
  {
    id: 'focus',
    name: 'Focus',
    description: 'Protect a little time with a 25 or 50 minute session.',
    source: 'Your focus sessions',
    styles: true,
  },
  {
    id: 'weekly-review',
    name: 'Week in view',
    description: 'Look back at finished tasks and where your week went.',
    source: 'Completed tasks assigned to you, or created by you without an assignee',
    styles: true,
  },
];

export const CardPreferencesSchema = z.object({
  order: z
    .array(CardIdSchema)
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length),
  styles: z.object({
    goals: CardStyleSchema.default('glance'),
    habits: CardStyleSchema,
    'habit-contributions': CardStyleSchema.default('glance'),
    focus: CardStyleSchema,
    'weekly-review': CardStyleSchema,
  }),
  dismissed: z.array(z.string().max(240)).max(100),
});
export type CardPreferences = z.infer<typeof CardPreferencesSchema>;
export type StyledCardId = keyof CardPreferences['styles'];
export const DEFAULT_CARD_PREFERENCES: CardPreferences = {
  order: ['attention', 'today', 'github'],
  styles: {
    goals: 'glance',
    habits: 'act',
    'habit-contributions': 'glance',
    focus: 'act',
    'weekly-review': 'act',
  },
  dismissed: [],
};
export const CardPreferenceChangeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('add'),
    id: CardIdSchema,
    index: z.number().int().min(0).max(7).optional(),
  }),
  z.object({ type: z.literal('remove'), id: CardIdSchema }),
  z.object({
    type: z.literal('move'),
    id: CardIdSchema,
    before: CardIdSchema.nullable(),
  }),
  z.object({
    type: z.literal('style'),
    id: z.enum(['habits', 'habit-contributions', 'focus', 'weekly-review', 'goals']),
    style: CardStyleSchema,
  }),
  z.object({ type: z.literal('dismiss'), key: z.string().min(1).max(240) }),
]);
export type CardPreferenceChange = z.infer<typeof CardPreferenceChangeSchema>;

/** Operations merge against the latest account state, avoiding lost edits across devices. */
export function changeCardPreferences(
  current: CardPreferences,
  change: CardPreferenceChange
): CardPreferences {
  const next = {
    order: [...current.order],
    styles: { ...current.styles },
    dismissed: [...current.dismissed],
  };
  if (change.type === 'add' && !next.order.includes(change.id))
    next.order.splice(change.index ?? next.order.length, 0, change.id);
  if (change.type === 'remove') next.order = next.order.filter((id) => id !== change.id);
  if (change.type === 'move' && next.order.includes(change.id) && change.before !== change.id) {
    next.order = next.order.filter((id) => id !== change.id);
    const index = change.before === null ? -1 : next.order.indexOf(change.before);
    next.order.splice(index < 0 ? next.order.length : index, 0, change.id);
  }
  if (change.type === 'style') next.styles[change.id] = change.style;
  if (change.type === 'dismiss')
    next.dismissed = [...new Set([...next.dismissed, change.key])].slice(-100);
  return next;
}

export const StudioDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });
export function studioLocalDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function shiftStudioDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
/** Previous complete Monday–Sunday week; calendar arithmetic is independent of DST. */
export function studioWeek(today: string, offset = 0) {
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = shiftStudioDate(today, -weekday - 7 + offset * 7);
  return {
    start,
    end: shiftStudioDate(start, 7),
    days: Array.from({ length: 7 }, (_, i) => shiftStudioDate(start, i)),
  };
}

export const HabitColorSchema = z.enum(['green', 'amber', 'berry', 'blue', 'coral', 'teal']);
export type HabitColor = z.infer<typeof HabitColorSchema>;
export const HabitIconSchema = z.enum([
  'check',
  'book',
  'guitar',
  'dumbbell',
  'walk',
  'water',
  'leaf',
  'heart',
  'moon',
  'pencil',
  'code',
  'music',
]);
export type HabitIcon = z.infer<typeof HabitIconSchema>;
/** Recent editable days plus an immutable prefix keep lifetime statistics small and exact. */
export const HabitHistorySchema = z.object({
  windowStart: StudioDateSchema,
  firstDayBefore: StudioDateSchema.nullable(),
  totalBefore: z.number().int().nonnegative(),
  longestBefore: z.number().int().nonnegative(),
  streakBefore: z.number().int().nonnegative(),
  days: z.array(StudioDateSchema),
});
export type HabitHistory = z.infer<typeof HabitHistorySchema>;
export const HabitInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  goal: z.string().trim().max(80).default(''),
  color: HabitColorSchema.optional(),
  // Optional for older clients/caches; the database supplies the default on creation.
  icon: HabitIconSchema.optional(),
});
export const HabitSchema = HabitInputSchema.extend({
  id: z.string().uuid(),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  days: z.array(StudioDateSchema),
  // Optional while old devices/caches transition; missing history is not a zero total.
  history: HabitHistorySchema.optional(),
});
export type StudioHabit = z.infer<typeof HabitSchema>;
export const FocusSessionSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid().nullable(),
  taskTitle: z.string().nullable(),
  durationSeconds: z.number(),
  elapsedSeconds: z.number(),
  resumedAt: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  status: z.enum(['running', 'paused', 'completed', 'ended']),
  revision: z.number(),
});
export type FocusSession = z.infer<typeof FocusSessionSchema>;
export function focusElapsed(
  session: Pick<FocusSession, 'elapsedSeconds' | 'resumedAt' | 'durationSeconds'>,
  now = Date.now()
) {
  return Math.min(
    session.durationSeconds,
    session.elapsedSeconds +
      (session.resumedAt
        ? Math.max(0, Math.floor((now - Date.parse(session.resumedAt)) / 1000))
        : 0)
  );
}
export const StudioSnapshotSchema = z.object({
  revision: z.number().int().nonnegative().default(0),
  preferences: CardPreferencesSchema,
  habits: z.array(HabitSchema),
  focus: z.object({
    active: FocusSessionSchema.nullable(),
    history: z.array(FocusSessionSchema),
  }),
  refreshedAt: z.string(),
  today: StudioDateSchema,
});
export type StudioSnapshot = z.infer<typeof StudioSnapshotSchema>;
export const WeeklyReviewSchema = z.object({
  start: StudioDateSchema,
  end: StudioDateSchema,
  total: z.number(),
  refreshedAt: z.string(),
  days: z.array(z.object({ date: StudioDateSchema, count: z.number() })),
  projects: z.array(
    z.object({
      id: z.string().nullable(),
      name: z.string(),
      count: z.number(),
    })
  ),
  tasks: z.array(z.object({ id: z.string(), title: z.string(), completedAt: z.string() })),
  nextOffset: z.number().nullable(),
});
export type WeeklyReview = z.infer<typeof WeeklyReviewSchema>;

/** Durable commands carry desired values; replaying a toggle would undo the user's intent. */
export const StudioCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('preferences'),
    changes: z.array(CardPreferenceChangeSchema).min(1).max(12),
  }),
  z.object({
    type: z.literal('check-in'),
    habitId: z.string().uuid(),
    day: StudioDateSchema,
    checked: z.boolean(),
    timeZone: z.string().min(1).max(100),
  }),
]);
export type StudioCommand = z.infer<typeof StudioCommandSchema>;
export const StudioOperationSchema = z.object({
  version: z.literal(1),
  id: z.string().uuid(),
  command: StudioCommandSchema,
});
export type StudioOperation = z.infer<typeof StudioOperationSchema>;
export const StudioAcknowledgmentSchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  preferences: CardPreferencesSchema,
});
export type StudioAcknowledgment = z.infer<typeof StudioAcknowledgmentSchema>;
export const CardStoreRecordSchema = z.object({
  version: z.literal(1),
  confirmed: StudioSnapshotSchema.nullable(),
  operations: z.array(StudioOperationSchema.extend({ failure: z.string().optional() })),
  faces: z.record(z.string(), z.object({ face: CardStyleSchema, defaultStyle: CardStyleSchema })),
});
export type CardStoreRecord = z.infer<typeof CardStoreRecordSchema>;
export function applyStudioCommand(
  snapshot: StudioSnapshot,
  command: StudioCommand
): StudioSnapshot {
  if (command.type === 'preferences')
    return {
      ...snapshot,
      preferences: command.changes.reduce(changeCardPreferences, snapshot.preferences),
    };
  return {
    ...snapshot,
    habits: snapshot.habits.map((habit) =>
      habit.id !== command.habitId
        ? habit
        : {
            ...habit,
            days: command.checked
              ? [...new Set([...habit.days, command.day])].sort()
              : habit.days.filter((day) => day !== command.day),
            history:
              habit.history && command.day >= habit.history.windowStart
                ? {
                    ...habit.history,
                    days: command.checked
                      ? [...new Set([...habit.history.days, command.day])].sort()
                      : habit.history.days.filter((day) => day !== command.day),
                  }
                : habit.history,
          }
    ),
  };
}
