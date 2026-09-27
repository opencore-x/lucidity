import { z } from 'zod';

export const PlanDateSchema = z.iso.date();
export const PlanTimeZoneSchema = z.string().min(1).max(100).refine((zone) => {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}, 'Choose a valid time zone.');

export const PlanTaskLinkSchema = z.object({
  kind: z.literal('task'),
  taskId: z.uuid(),
  occurrenceId: z.uuid().nullable(),
  focus: z.boolean(),
});
export const PlanNewTaskSchema = z.object({
  kind: z.literal('new'),
  taskId: z.uuidv7(),
  title: z.string().trim().min(1).max(500),
  focus: z.boolean(),
});
export const PlanInputItemSchema = z.discriminatedUnion('kind', [PlanTaskLinkSchema, PlanNewTaskSchema]);
export const SaveDayPlanSchema = z.object({
  timeZone: PlanTimeZoneSchema,
  revision: z.number().int().min(0),
  mutationId: z.uuidv7(),
  items: z.array(PlanInputItemSchema).max(30),
}).superRefine(({ items }, context) => {
  if (items.filter((item) => item.focus).length > 1)
    context.addIssue({ code: 'custom', message: 'Choose one main focus.', path: ['items'] });
  const links = items.map((item) => `${item.taskId}:${item.kind === 'task' ? item.occurrenceId ?? '' : ''}`);
  if (new Set(links).size !== links.length)
    context.addIssue({ code: 'custom', message: 'A task can appear only once in a plan.', path: ['items'] });
  const newIds = items.filter((item) => item.kind === 'new').map((item) => item.taskId);
  if (newIds.some((id) => items.filter((item) => item.taskId === id).length > 1))
    context.addIssue({ code: 'custom', message: 'New tasks need separate identities.', path: ['items'] });
});

export type PlanTaskLink = z.infer<typeof PlanTaskLinkSchema>;
export type PlanInputItem = z.infer<typeof PlanInputItemSchema>;
export type SaveDayPlan = z.infer<typeof SaveDayPlanSchema>;

/** A task becoming private or deleted leaves a placeholder, never a cached title. */
export interface PlanTask {
  id: string;
  title: string;
  projectName: string | null;
  projectKey: string | null;
  taskNumber: number | null;
  occurrenceId: string | null;
  completed: boolean;
  canComplete: boolean;
}
export interface DayPlanItem extends PlanTaskLink { task: PlanTask | null }
export interface DayPlan {
  date: string;
  timeZone: string;
  revision: number;
  updatedAt: string;
  items: DayPlanItem[];
}
export interface DayPlanResponse { plan: DayPlan | null; previous: DayPlan | null }

export const InterpretDayPlanSchema = z.object({ text: z.string().trim().min(1).max(4000) });
export interface PlanSuggestion {
  words: string;
  title: string;
  task: PlanTask | null;
  focus: boolean;
}
export interface PlanInterpretation {
  suggestions: PlanSuggestion[];
  unresolved: string[];
}

export function localPlanDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (name: string) => parts.find((part) => part.type === name)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export const planItemKey = (item: Pick<PlanTaskLink, 'taskId' | 'occurrenceId'>): string =>
  `${item.taskId}:${item.occurrenceId ?? ''}`;
