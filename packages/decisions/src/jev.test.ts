import test from 'node:test';
import assert from 'node:assert/strict';
import { JevDecisionClient, JEV_MODEL } from './jev.js';
import { gateDecision } from './gate.js';
import type { DecisionQuestion, DecisionRequest } from './types.js';

const questions = {
  route: {
    type: 'choice',
    instructions: 'Pick the intent.',
    criteria: { task: 'Task', other: 'Other' },
  },
  urgent: { type: 'boolean', instructions: 'Is this urgent?' },
  priority: {
    type: 'score',
    instructions: 'Assess priority.',
    criteria: ['low', 'medium', 'high'],
  },
} as const satisfies Record<string, DecisionQuestion>;
const request = { state: 'Buy milk', questions };
const response = () => ({
  model: JEV_MODEL,
  answers: {
    route: {
      type: 'choice',
      choice: 'task',
      probabilities: { task: 0.8, other: 0.2 },
    },
    urgent: { type: 'boolean', probability: 0.1 },
    priority: {
      type: 'score',
      score: 0.2,
      probabilities: { '0': 0.8, '1': 0.2, '2': 0 },
    },
  },
  usage: { inputTokens: 300, outputTokens: 30 },
  providerMetadata: {
    typesafe: { confidence: { route: 0.96, priority: 0.7 } },
    gateway: { cost: '0', marketCost: '0.0000126' },
  },
});
function clientWith(body: unknown, status = 200) {
  return new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async () => Response.json(body, { status }),
  });
}

test('batches typed questions in one authenticated call and preserves confidence separately', async () => {
  let calls = 0;
  const client = new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async (url, init) => {
      calls++;
      assert.equal(url, 'https://ai-gateway.vercel.sh/v1/evaluate');
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Bearer secret-key',
      );
      assert.equal(init?.redirect, 'error');
      assert.deepEqual(JSON.parse(init?.body as string), {
        model: JEV_MODEL,
        state: request.state,
        questions,
      });
      return Response.json(response());
    },
  });
  const result = await client.evaluate(request);
  assert.equal(calls, 1);
  assert.ok(result.ok);
  assert.equal(result.answers.route.choice, 'task');
  assert.equal(result.answers.route.probabilities.task, 0.8);
  assert.equal(result.answers.route.confidence, 0.96);
  assert.equal(result.answers.urgent.probability, 0.1);
  assert.equal(result.answers.priority.score, 0.2);
  assert.equal(result.costUsd, 0);
  assert.equal(result.marketCostUsd, 0.0000126);
  assert.equal(result.usage?.inputTokens, 300);
  assert.deepEqual(
    gateDecision(result.answers.route, {
      minConfidence: 0.9,
      abstain: ['other'],
    }),
    { accepted: true, choice: 'task' },
  );
  assert.ok(!JSON.stringify(client).includes('secret-key'));
});

test('accepts direct confidence, and missing cost/confidence stay unknown', async () => {
  const body = response();
  const { providerMetadata: _, ...withoutMetadata } = body;
  const missing = await clientWith(withoutMetadata).evaluate(request);
  assert.ok(missing.ok);
  assert.equal(missing.costUsd, undefined);
  assert.deepEqual(
    gateDecision(missing.answers.route, { minConfidence: 0.5, abstain: [] }),
    { accepted: false, reason: 'missing_confidence' },
  );
  Object.assign(withoutMetadata.answers.route, { confidence: 0.95 });
  const direct = await clientWith(withoutMetadata).evaluate(request);
  assert.ok(direct.ok);
  assert.equal(direct.answers.route.confidence, 0.95);
});

test('rejects malformed and out-of-vocabulary provider results', async () => {
  const mutations: ((body: any) => void)[] = [
    (body) => {
      body.model = 'different-model';
    },
    (body) => {
      delete body.answers.urgent;
    },
    (body) => {
      body.answers.route.choice = 'delete_everything';
    },
    (body) => {
      body.answers.route.probabilities = { task: 1 };
    },
    (body) => {
      body.answers.route.probabilities = { task: 0.8, other: 0.8 };
    },
    (body) => {
      body.answers.urgent.probability = 1.1;
    },
    (body) => {
      body.answers.priority.score = 9;
    },
    (body) => {
      body.answers.priority.probabilities = { low: 1, medium: 0, high: 0 };
    },
    (body) => {
      body.answers.route.confidence = 0.5;
    }, // conflicting metadata
    (body) => {
      body.providerMetadata.typesafe.confidence.route = '0.99';
    },
  ];
  for (const mutate of mutations) {
    const body = response();
    mutate(body);
    const result = await clientWith(body).evaluate(request);
    assert.ok(!result.ok);
    assert.equal(result.reason, 'invalid_response');
  }
});

test('billing, authentication, rate limits, and outages defer without retries or raw errors', async () => {
  for (const [status, type, reason] of [
    [400, 'invalid_request', 'invalid_request'],
    [422, 'invalid_request', 'invalid_request'],
    [403, 'customer_verification_required', 'billing'],
    [401, 'unauthorized', 'authentication'],
    [402, 'insufficient_credits', 'billing'],
    [429, 'rate_limit_exceeded', 'rate_limit'],
    [503, 'provider_error', 'unavailable'],
  ] as const) {
    let calls = 0;
    const client = new JevDecisionClient({
      apiKey: 'secret-key',
      fetch: async () => {
        calls++;
        return Response.json(
          { error: { type, message: 'secret-key PRIVATE TASK' } },
          { status },
        );
      },
    });
    const result = await client.evaluate(request);
    assert.ok(!result.ok);
    assert.equal(result.reason, reason);
    assert.equal(result.status, status);
    assert.equal(calls, 1);
    assert.ok(!JSON.stringify(result).includes('secret-key'));
    assert.ok(!JSON.stringify(result).includes('PRIVATE TASK'));
  }
});

test('a model restricted to paid credits is a billing failure, not a rejected key', async () => {
  const client = new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async () => Response.json({ error: {
      type: 'no_providers_available',
      message: 'Free tier users do not have access to this model.',
      param: { name: 'RestrictedModelsError', statusCode: 403 },
    } }, { status: 403 }),
  });
  const result = await client.evaluate(request);
  assert.ok(!result.ok);
  assert.equal(result.reason, 'billing');
  assert.equal(result.status, 403);
});

test('network errors and non-JSON responses are safe failures', async () => {
  const throwing = new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async () => {
      throw new Error('secret-key');
    },
  });
  const failure = await throwing.evaluate(request);
  assert.ok(!failure.ok);
  assert.equal(failure.reason, 'unavailable');
  assert.ok(!JSON.stringify(failure).includes('secret-key'));
  const invalid = new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async () => new Response('<html>error</html>'),
  });
  const malformed = await invalid.evaluate(request);
  assert.ok(!malformed.ok);
  assert.equal(malformed.reason, 'invalid_response');
});

test('invalid requests and already-cancelled calls do not reach the network', async () => {
  let calls = 0;
  const client = new JevDecisionClient({
    apiKey: 'secret-key',
    fetch: async () => {
      calls++;
      return Response.json(response());
    },
  });
  const controller = new AbortController();
  controller.abort();
  const cancelled = await client.evaluate({
    ...request,
    signal: controller.signal,
  });
  assert.ok(!cancelled.ok);
  assert.equal(cancelled.reason, 'cancelled');
  const invalidRequests: DecisionRequest<Record<string, DecisionQuestion>>[] = [
    { state: '', questions: {} },
    { ...request, state: 'x'.repeat(128_001) },
    {
      state: '',
      questions: {
        broken: {
          type: 'choice' as const,
          instructions: 'Pick.',
          criteria: { only: 'One option' },
        },
      },
    },
  ];
  for (const input of invalidRequests) {
    const result = await client.evaluate(input);
    assert.ok(!result.ok);
    assert.equal(result.reason, 'invalid_request');
  }
  assert.equal(calls, 0);
});

test('deadline includes response-body reading and caller cancellation is distinct', async () => {
  for (const cancellation of [false, true]) {
    const caller = new AbortController();
    const client = new JevDecisionClient({
      apiKey: 'secret-key',
      timeoutMs: cancellation ? 500 : 20,
      fetch: async (_url, init) => {
        if (cancellation) setTimeout(() => caller.abort(), 5);
        return new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener(
                'abort',
                () => controller.error(new Error('aborted')),
                { once: true },
              );
            },
          }),
        );
      },
    });
    const result = await client.evaluate({ ...request, signal: caller.signal });
    assert.ok(!result.ok);
    assert.equal(result.reason, cancellation ? 'cancelled' : 'timeout');
  }
});

test('abstention and low confidence never accept; threshold is explicit and validated', () => {
  const answer = {
    type: 'choice' as const,
    choice: 'unclear',
    probabilities: { unclear: 1 },
    confidence: 1,
  };
  assert.deepEqual(
    gateDecision(answer, { minConfidence: 0.9, abstain: ['unclear'] }),
    { accepted: false, reason: 'unclear' },
  );
  assert.deepEqual(
    gateDecision(
      { ...answer, confidence: 0.89 },
      { minConfidence: 0.9, abstain: [] },
    ),
    { accepted: false, reason: 'low_confidence' },
  );
  assert.throws(
    () => gateDecision(answer, { minConfidence: NaN, abstain: [] }),
    /threshold/,
  );
});
