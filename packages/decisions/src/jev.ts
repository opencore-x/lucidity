import type {
  AnswerFor,
  DecisionClient,
  DecisionFailureReason,
  DecisionQuestion,
  DecisionRequest,
  DecisionResult,
} from './types.js';

export const JEV_MODEL = 'typesafe-ai/jev';
const ENDPOINT = 'https://ai-gateway.vercel.sh/v1/evaluate';
export const DEFAULT_DECISION_TIMEOUT_MS = 2_000;

type ObjectValue = Record<string, unknown>;
function object(value: unknown): value is ObjectValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function probability(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}
function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function money(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  if (typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value)) return;
  const parsed = Number(value);
  return nonnegative(parsed) ? parsed : undefined;
}

function distribution(
  value: unknown,
  options: string[],
): value is Record<string, number> {
  if (!object(value) || Object.keys(value).length !== options.length)
    return false;
  if (
    !options.every(
      (key) => Object.hasOwn(value, key) && probability(value[key]),
    )
  )
    return false;
  // Allow provider rounding, but reject incomplete/invalid distributions.
  const sum = options.reduce((total, key) => total + (value[key] as number), 0);
  return Math.abs(sum - 1) <= 0.02;
}

function validQuestions(questions: Record<string, DecisionQuestion>): boolean {
  if (!object(questions) || Object.keys(questions).length === 0) return false;
  return Object.values(questions).every((question) => {
    if (
      !object(question) ||
      typeof question.instructions !== 'string' ||
      !question.instructions.trim()
    )
      return false;
    if (question.type === 'boolean') return true;
    if (question.type === 'choice') {
      return (
        object(question.criteria) &&
        Object.keys(question.criteria).length >= 2 &&
        Object.keys(question.criteria).length <= 255 &&
        Object.entries(question.criteria).every(
          ([key, value]) =>
            key.length > 0 &&
            typeof value === 'string' &&
            value.trim().length > 0,
        )
      );
    }
    return (
      question.type === 'score' &&
      Array.isArray(question.criteria) &&
      question.criteria.length >= 2 &&
      question.criteria.length <= 10 &&
      question.criteria.every(
        (level) => typeof level === 'string' && level.trim().length > 0,
      )
    );
  });
}

function parseAnswers<Q extends Record<string, DecisionQuestion>>(
  body: ObjectValue,
  questions: Q,
) {
  if (!object(body.answers)) return;
  const metadata = object(body.providerMetadata) ? body.providerMetadata : {};
  const typesafe = object(metadata.typesafe) ? metadata.typesafe : {};
  const confidence = object(typesafe.confidence) ? typesafe.confidence : {};
  const entries: [string, unknown][] = [];
  for (const [key, question] of Object.entries(questions)) {
    const answer = body.answers[key];
    if (
      !Object.hasOwn(body.answers, key) ||
      !object(answer) ||
      answer.type !== question.type
    )
      return;
    if (question.type === 'boolean') {
      if (!probability(answer.probability)) return;
      entries.push([key, { type: 'boolean', probability: answer.probability }]);
      continue;
    }
    const direct = answer.confidence;
    const extra = Object.hasOwn(confidence, key) ? confidence[key] : undefined;
    if (
      (direct !== undefined && !probability(direct)) ||
      (extra !== undefined && !probability(extra))
    )
      return;
    if (
      direct !== undefined &&
      extra !== undefined &&
      Math.abs((direct as number) - (extra as number)) > 0.000001
    )
      return;
    const certainty = direct ?? extra;
    const common = certainty === undefined ? {} : { confidence: certainty };
    if (question.type === 'choice') {
      if (
        typeof answer.choice !== 'string' ||
        !Object.hasOwn(question.criteria, answer.choice) ||
        !distribution(answer.probabilities, Object.keys(question.criteria))
      )
        return;
      entries.push([
        key,
        {
          type: 'choice',
          choice: answer.choice,
          probabilities: answer.probabilities,
          ...common,
        },
      ]);
    } else {
      const levels = question.criteria.map((_, index) => String(index));
      if (
        !nonnegative(answer.score) ||
        answer.score > question.criteria.length - 1 ||
        !distribution(answer.probabilities, levels)
      )
        return;
      entries.push([
        key,
        {
          type: 'score',
          score: answer.score,
          probabilities: answer.probabilities,
          ...common,
        },
      ]);
    }
  }
  return Object.fromEntries(entries) as { [K in keyof Q]: AnswerFor<Q[K]> };
}

function httpFailure(status: number, body: unknown): DecisionFailureReason {
  const error = object(body) && object(body.error) ? body.error : {};
  const details = object(error.param) ? error.param : {};
  if (error.type === 'customer_verification_required' || status === 402 ||
    (status === 403 && details.name === 'RestrictedModelsError'))
    return 'billing';
  if (status === 401 || status === 403) return 'authentication';
  if (status === 400 || status === 422) return 'invalid_request';
  if (status === 429) return 'rate_limit';
  return 'unavailable';
}

export interface JevDecisionClientOptions {
  apiKey: string;
  timeoutMs?: number;
  /** Test seam. Production calls always use the fixed HTTPS Gateway endpoint. */
  fetch?: typeof fetch;
}

/** A single bounded attempt. The caller owns fallback and any eventual action. */
export class JevDecisionClient implements DecisionClient {
  #apiKey: string;
  #fetch: typeof fetch;
  #timeoutMs: number;

  constructor(options: JevDecisionClientOptions) {
    this.#apiKey = options.apiKey.trim();
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS;
    if (!this.#apiKey || /[\r\n]/.test(this.#apiKey))
      throw new Error('A valid AI Gateway key is required.');
    if (
      !Number.isInteger(this.#timeoutMs) ||
      this.#timeoutMs < 1 ||
      this.#timeoutMs > 30_000
    ) {
      throw new Error('Decision timeout must be between 1 and 30000 ms.');
    }
  }

  async evaluate<Q extends Record<string, DecisionQuestion>>(
    request: DecisionRequest<Q>,
  ): Promise<DecisionResult<Q>> {
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const fail = (
      reason: DecisionFailureReason,
      status?: number,
    ): DecisionResult<Q> => ({
      ok: false,
      reason,
      elapsedMs: elapsed(),
      ...(status === undefined ? {} : { status }),
    });
    if (request.signal?.aborted) return fail('cancelled');
    let payload: string;
    try {
      if (!validQuestions(request.questions) || request.state === undefined)
        return fail('invalid_request');
      payload = JSON.stringify({
        model: JEV_MODEL,
        state: request.state,
        questions: request.questions,
      });
      // Byte guard, not a token estimate. Reject oversized state instead of silently truncating it.
      if (new TextEncoder().encode(payload).length > 128_000)
        return fail('invalid_request');
    } catch {
      return fail('invalid_request');
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    request.signal?.addEventListener('abort', cancel, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#timeoutMs);
    try {
      const response = await this.#fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          'Content-Type': 'application/json',
        },
        body: payload,
        signal: controller.signal,
        redirect: 'error',
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (request.signal?.aborted) return fail('cancelled');
      if (timedOut) return fail('timeout');
      if (!response.ok)
        return fail(httpFailure(response.status, body), response.status);
      if (!object(body) || body.model !== JEV_MODEL)
        return fail('invalid_response');
      const answers = parseAnswers(body, request.questions);
      if (!answers) return fail('invalid_response');
      const meta = object(body.providerMetadata) ? body.providerMetadata : {};
      const gateway = object(meta.gateway) ? meta.gateway : {};
      const usage =
        object(body.usage) &&
        nonnegative(body.usage.inputTokens) &&
        nonnegative(body.usage.outputTokens)
          ? {
              inputTokens: body.usage.inputTokens,
              outputTokens: body.usage.outputTokens,
            }
          : undefined;
      return {
        ok: true,
        answers,
        model: JEV_MODEL,
        elapsedMs: elapsed(),
        usage,
        costUsd: money(gateway.cost),
        marketCostUsd: money(gateway.marketCost),
      };
    } catch {
      // Never propagate provider bodies, request state, headers, or credential-bearing exceptions.
      return fail(
        request.signal?.aborted
          ? 'cancelled'
          : timedOut
            ? 'timeout'
            : 'unavailable',
      );
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', cancel);
    }
  }
}
