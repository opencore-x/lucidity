import { z } from 'zod';

const words = z.string().trim().min(1).max(4000);
const title = z.string().trim().min(1).max(300);
export const DayPlanningProjectSchema = z.object({
  id: z.uuid(), name: z.string().max(255), key: z.string().nullable(),
});
export const DayPlanningActionSchema = z.strictObject({
  words, title, projectId: z.uuid().nullable(),
  taskNumber: z.number().int().positive().nullable(), focus: z.boolean(),
});
export const DayPlanningExtractionSchema = z.strictObject({
  actions: z.array(DayPlanningActionSchema).max(30),
  questions: z.array(z.strictObject({ words, question: title })).max(12),
});
export const DayPlanningCandidateSchema = z.object({
  id: z.uuid(), title: z.string().max(500), projectId: z.uuid().nullable(),
  projectName: z.string().nullable(), taskNumber: z.number().int().nullable(),
});
export const DayPlanningMatchesSchema = z.strictObject({
  matches: z.array(z.strictObject({
    actionIndex: z.number().int().min(0).max(29),
    taskId: z.uuid().nullable(), question: title.nullable(),
  })).max(30),
});
export const DayPlanningContextSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('extract'), projects: z.array(DayPlanningProjectSchema).max(200) }),
  z.object({ phase: z.literal('match'), actions: z.array(DayPlanningActionSchema).max(30),
    candidates: z.array(z.object({ actionIndex: z.number().int().min(0).max(29),
      tasks: z.array(DayPlanningCandidateSchema).max(10) })).max(30) }),
]);
export const DayPlanningReviewSchema = z.object({
  text: words, extraction: DayPlanningExtractionSchema, matching: DayPlanningMatchesSchema,
});
export type DayPlanningAction = z.infer<typeof DayPlanningActionSchema>;
export type DayPlanningExtraction = z.infer<typeof DayPlanningExtractionSchema>;
export type DayPlanningMatches = z.infer<typeof DayPlanningMatchesSchema>;
export type DayPlanningContext = z.infer<typeof DayPlanningContextSchema>;
export type DayPlanningProject = z.infer<typeof DayPlanningProjectSchema>;
export type DayPlanningCandidate = z.infer<typeof DayPlanningCandidateSchema>;
export type DayPlanningReview = z.infer<typeof DayPlanningReviewSchema>;

export const dayPlanningOutputSchema = (phase: DayPlanningContext['phase']) =>
  z.toJSONSchema(phase === 'extract' ? DayPlanningExtractionSchema : DayPlanningMatchesSchema, { target: 'draft-7' });

const normalized = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
export function validateDayPlanningExtraction(text: string, result: DayPlanningExtraction, projects: DayPlanningProject[]) {
  if (result.actions.filter((action) => action.focus).length > 1)
    throw new Error('The plan needs one main focus. Please review again.');
  for (const item of [...result.actions, ...result.questions]) {
    if (!normalized(text).includes(normalized(item.words)))
      throw new Error('The plan could not be checked against your words. Please review again.');
  }
  for (const action of result.actions) {
    if (/^(?:and|i|then|also|so|but|today|okay|ok)[.!?]*$/i.test(action.title) ||
      !/\p{L}/u.test(action.title))
      throw new Error('The plan contains an unfinished thought. Please review again.');
    if (action.projectId && !projects.some((project) => project.id === action.projectId))
      throw new Error('A project in this plan is unavailable. Please review again.');
  }
  return result;
}
export function validateDayPlanningMatches(context: Extract<DayPlanningContext, { phase: 'match' }>, result: DayPlanningMatches) {
  const indexes = result.matches.map((match) => match.actionIndex);
  if (indexes.length !== context.actions.length || new Set(indexes).size !== indexes.length ||
    indexes.some((index) => !context.actions[index]))
    throw new Error('The task matches are incomplete. Please review again.');
  for (const match of result.matches) {
    if (!match.taskId) continue;
    const action = context.actions[match.actionIndex]!;
    const task = context.candidates.find((group) => group.actionIndex === match.actionIndex)?.tasks.find((item) => item.id === match.taskId);
    if (!task || (action.projectId && action.projectId !== task.projectId) ||
      (action.taskNumber !== null && (!action.projectId || action.taskNumber !== task.taskNumber)) || match.question)
      throw new Error('A suggested task could not be verified. Please review again.');
  }
  return result;
}
