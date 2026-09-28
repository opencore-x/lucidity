import {
  DayPlanningContextSchema, DayPlanningExtractionSchema, DayPlanningMatchesSchema,
  validateDayPlanningExtraction, validateDayPlanningMatches,
  type DayPlanningContext, type DayPlanningExtraction, type DayPlanningReview, type PlanInterpretation,
} from '@lucidity/shared';
import { withRequestTimeout } from './request-timeout';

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
  const serverRequest = async <T>(request: (signal: AbortSignal) => Promise<T>) => {
    try { return await withRequestTimeout(signal, request); }
    catch (error) {
      if (signal.aborted) throw new Error('Review stopped. Your words are saved.');
      if (error instanceof Error && error.name === 'AbortError')
        throw new Error('The server took too long to respond. Your words are saved; try again.');
      throw error;
    }
  };
  check(); progress('thinking');
  const context = DayPlanningContextSchema.parse(await serverRequest(dependencies.context));
  if (context.phase !== 'extract') throw new Error('Daily planning needs a server update.');
  check();
  const extraction = validateDayPlanningExtraction(text,
    DayPlanningExtractionSchema.parse(await dependencies.think(text, context, signal)), context.projects);
  check(); progress('searching');
  const matching = DayPlanningContextSchema.parse(await serverRequest((requestSignal) => dependencies.candidates(text, extraction, requestSignal)));
  if (matching.phase !== 'match') throw new Error('Daily planning needs a server update.');
  check();
  // When nothing is a candidate there is nothing to ask the model to compare.
  const proposed = matching.candidates.some((group) => group.tasks.length)
    ? (progress('matching'), await dependencies.think(text, matching, signal))
    : { matches: extraction.actions.map((_, actionIndex) => ({ actionIndex, taskId: null, question: null })) };
  const result = validateDayPlanningMatches(matching, DayPlanningMatchesSchema.parse(proposed));
  check();
  const reviewed = await serverRequest((requestSignal) => dependencies.review({ text, extraction, matching: result }, requestSignal));
  if (signal.aborted) throw new Error('Review stopped. Your words are saved.');
  return reviewed;
}
