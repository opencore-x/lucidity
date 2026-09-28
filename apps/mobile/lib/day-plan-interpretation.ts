import {
  DayPlanningContextSchema, DayPlanningExtractionSchema, DayPlanningMatchesSchema,
  validateDayPlanningExtraction, validateDayPlanningMatches,
  type DayPlanningContext, type DayPlanningExtraction, type DayPlanningReview, type PlanInterpretation,
} from '@lucidity/shared';

export type PlanningProgress = 'thinking' | 'searching' | 'matching';
export interface DayPlanningDependencies {
  check: () => void;
  context: (signal: AbortSignal) => Promise<unknown>;
  think: (text: string, context: DayPlanningContext, signal: AbortSignal) => Promise<unknown>;
  candidates: (text: string, extraction: DayPlanningExtraction, signal: AbortSignal) => Promise<unknown>;
  review: (input: DayPlanningReview, signal: AbortSignal) => Promise<PlanInterpretation>;
}
/** Interpretation is read-only throughout. A cancelled/failed attempt never becomes a partial draft. */
export async function interpretDailyPlan(text: string, dependencies: DayPlanningDependencies,
  signal: AbortSignal, progress: (state: PlanningProgress) => void = () => {}) {
  const check = () => { if (signal.aborted) throw new Error('Review stopped. Your words are saved.'); dependencies.check(); };
  check(); progress('thinking');
  const context = DayPlanningContextSchema.parse(await dependencies.context(signal));
  if (context.phase !== 'extract') throw new Error('Daily planning needs a server update.');
  check();
  const extraction = validateDayPlanningExtraction(text,
    DayPlanningExtractionSchema.parse(await dependencies.think(text, context, signal)), context.projects);
  check(); progress('searching');
  const matching = DayPlanningContextSchema.parse(await dependencies.candidates(text, extraction, signal));
  if (matching.phase !== 'match') throw new Error('Daily planning needs a server update.');
  check();
  // When nothing is a candidate there is nothing to ask the model to compare.
  const proposed = matching.candidates.some((group) => group.tasks.length)
    ? (progress('matching'), await dependencies.think(text, matching, signal))
    : { matches: extraction.actions.map((_, actionIndex) => ({ actionIndex, taskId: null, question: null })) };
  const result = validateDayPlanningMatches(matching, DayPlanningMatchesSchema.parse(proposed));
  check();
  const reviewed = await dependencies.review({ text, extraction, matching: result }, signal);
  if (signal.aborted) throw new Error('Review stopped. Your words are saved.');
  return reviewed;
}
