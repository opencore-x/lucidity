import type { ChoiceAnswer } from './types.js';

/** Thresholds must be evaluated for each task. Acceptance is never permission to act. */
export function gateDecision<T extends string>(
  answer: ChoiceAnswer<T>,
  options: { minConfidence: number; abstain: readonly T[] },
):
  | { accepted: true; choice: T }
  | {
      accepted: false;
      reason: 'unclear' | 'missing_confidence' | 'low_confidence';
    } {
  if (
    !Number.isFinite(options.minConfidence) ||
    options.minConfidence < 0 ||
    options.minConfidence > 1
  ) {
    throw new Error('Decision confidence threshold must be between 0 and 1.');
  }
  if (options.abstain.includes(answer.choice))
    return { accepted: false, reason: 'unclear' };
  if (answer.confidence === undefined)
    return { accepted: false, reason: 'missing_confidence' };
  if (
    !Number.isFinite(answer.confidence) ||
    answer.confidence < options.minConfidence ||
    answer.confidence > 1
  ) {
    return { accepted: false, reason: 'low_confidence' };
  }
  return { accepted: true, choice: answer.choice };
}
