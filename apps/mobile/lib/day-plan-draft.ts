import { z } from 'zod';
import { PlanInputItemSchema, SaveDayPlanSchema, type DayPlan, type PlanInputItem, type PlanInterpretation, type PlanTask, type SaveDayPlan } from '@lucidity/shared';

const TaskSchema = z.object({ id: z.string(), title: z.string(), projectName: z.string().nullable(), projectKey: z.string().nullable(),
  taskNumber: z.number().nullable(), occurrenceId: z.string().nullable(), completed: z.boolean(), canComplete: z.boolean() });
const DraftItemSchema = z.object({ input: PlanInputItemSchema, task: TaskSchema.nullable(), source: z.enum(['manual', 'suggested']).optional() });
export const PlanDraftSchema = z.object({
  version: z.literal(1), revision: z.number().int().min(0), text: z.string(),
  stage: z.enum(['capture', 'review']), items: z.array(DraftItemSchema).max(30),
  unresolved: z.array(z.string()), pendingSave: SaveDayPlanSchema.nullable(),
});
export type PlanDraft = z.infer<typeof PlanDraftSchema>;
export type DraftPlanItem = PlanDraft['items'][number];

export function beginPlanDraft(plan: DayPlan | null): PlanDraft {
  return { version: 1, revision: plan?.revision ?? 0, text: '', stage: plan ? 'review' : 'capture',
    items: plan?.items.map(({ task, ...input }) => ({ input, task })) ?? [], unresolved: [], pendingSave: null };
}
export const draftItemKey = ({ input }: DraftPlanItem): string => `${input.taskId}:${input.kind === 'task' ? input.occurrenceId ?? '' : ''}`;
export function addDraftTask(draft: PlanDraft, task: PlanTask): PlanDraft {
  const item: DraftPlanItem = { input: { kind: 'task', taskId: task.id, occurrenceId: task.occurrenceId, focus: false }, task };
  if (draft.items.some((existing) => draftItemKey(existing) === draftItemKey(item)) || draft.items.length >= 30) return draft;
  return { ...draft, pendingSave: null, items: [...draft.items, item] };
}
export function reviewPlanDraft(draft: PlanDraft, result: PlanInterpretation, newId: () => string): PlanDraft {
  let next: PlanDraft = { ...draft, stage: 'review', unresolved: result.unresolved, pendingSave: null,
    items: draft.items.filter((item) => item.source !== 'suggested' &&
      !(draft.text.trim() && item.input.kind === 'new' && /^(and|i)$/i.test(item.input.title.trim()))) };
  for (const suggestion of result.suggestions) {
    if (next.items.length >= 30) { next.unresolved = [...next.unresolved, suggestion.words]; continue; }
    const input: PlanInputItem = suggestion.task
      ? { kind: 'task', taskId: suggestion.task.id, occurrenceId: suggestion.task.occurrenceId, focus: false }
      : { kind: 'new', taskId: newId(), title: suggestion.title, focus: false };
    const item: DraftPlanItem = { input, task: suggestion.task, source: 'suggested' };
    if (next.items.some((existing) => draftItemKey(existing) === draftItemKey(item) ||
      (existing.input.kind === 'new' && input.kind === 'new' && existing.input.title.toLowerCase() === input.title.toLowerCase()))) continue;
    input.focus = suggestion.focus && !next.items.some((existing) => existing.input.focus);
    next = { ...next, items: [...next.items, item] };
  }
  return next;
}
export function preparePlanSave(draft: PlanDraft, timeZone: string, newId: () => string): SaveDayPlan {
  return draft.pendingSave ?? SaveDayPlanSchema.parse({ revision: draft.revision, timeZone,
    mutationId: newId(), items: draft.items.map((item) => item.input) });
}
