export type DecisionState =
  | string
  | number
  | boolean
  | null
  | DecisionState[]
  | { [key: string]: DecisionState };

export type DecisionQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'boolean'; instructions: string }
  | { type: 'score'; instructions: string; criteria: readonly string[] };

export interface ChoiceAnswer<T extends string = string> {
  type: 'choice';
  choice: T;
  probabilities: Record<T, number>;
  /** Provider statistic, distinct from the selected option's probability. */
  confidence?: number;
}

export interface ScoreAnswer {
  type: 'score';
  score: number;
  probabilities: Record<string, number>;
  confidence?: number;
}

export interface BooleanAnswer {
  type: 'boolean';
  probability: number;
}

export type AnswerFor<Q extends DecisionQuestion> = Q extends { type: 'choice' }
  ? ChoiceAnswer<Extract<keyof Q['criteria'], string>>
  : Q extends { type: 'score' }
    ? ScoreAnswer
    : BooleanAnswer;

export interface DecisionRequest<Q extends Record<string, DecisionQuestion>> {
  state: DecisionState;
  questions: Q;
  signal?: AbortSignal;
}

export type DecisionFailureReason =
  | 'invalid_request'
  | 'authentication'
  | 'billing'
  | 'rate_limit'
  | 'unavailable'
  | 'invalid_response'
  | 'timeout'
  | 'cancelled';

export type DecisionResult<Q extends Record<string, DecisionQuestion>> =
  | {
      ok: true;
      answers: { [K in keyof Q]: AnswerFor<Q[K]> };
      model: string;
      elapsedMs: number;
      usage?: { inputTokens: number; outputTokens: number };
      /** Provider-reported dollars; absent means unknown, not free. */
      costUsd?: number;
      marketCostUsd?: number;
    }
  | {
      ok: false;
      reason: DecisionFailureReason;
      elapsedMs: number;
      status?: number;
    };

/** Decisions only. Implementations cannot call tools or mutate Lucidity tasks. */
export interface DecisionClient {
  evaluate<Q extends Record<string, DecisionQuestion>>(
    request: DecisionRequest<Q>,
  ): Promise<DecisionResult<Q>>;
}
