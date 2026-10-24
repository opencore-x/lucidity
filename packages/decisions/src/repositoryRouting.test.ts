import test from 'node:test';
import assert from 'node:assert/strict';
import {
  routeRepository,
  type RepositoryRoutingInput,
} from './repositoryRouting.js';
import type { DecisionClient } from './types.js';

const input: RepositoryRoutingInput = {
  instruction: '@lucid fix the chat keyboard',
  hostedConsent: true,
  candidates: [
    { id: 'lucidity', name: 'Lucidity', metadataRevision: '1' },
    { id: 'lucidity-docs', name: 'Lucidity docs', metadataRevision: '2' },
  ],
};
function client(
  intent: string,
  repository: string,
  observe?: (value: unknown) => void,
): DecisionClient {
  return {
    evaluate: async (request) => {
      observe?.(request);
      return {
        ok: true,
        model: 'fixture',
        elapsedMs: 10,
        costUsd: 0.001,
        answers: {
          intent: {
            type: 'choice',
            choice: intent,
            probabilities: { code: 1, general: 0, insufficient: 0 },
          },
          repository: {
            type: 'choice',
            choice: repository,
            probabilities: { r0: 0.4, r1: 0.6, none: 0 },
          },
        },
      } as never;
    },
  };
}
test('an explicit selection or named repository wins without sending hosted context', async () => {
  const forbidden: DecisionClient = {
    evaluate: async () => {
      throw Error('Must not transmit');
    },
  };
  assert.equal(
    (
      await routeRepository(forbidden, {
        ...input,
        selectedRepositoryId: 'lucidity',
        hostedConsent: false,
      })
    ).method,
    'selected',
  );
  const named = await routeRepository(forbidden, {
    ...input,
    instruction: '@lucid fix lucidity-docs installation',
    hostedConsent: false,
  });
  assert.equal(named.repositoryId, 'lucidity-docs');
  assert.equal(named.method, 'named');
  assert.equal(
    (
      await routeRepository(forbidden, {
        ...input,
        selectedRepositoryId: 'unavailable',
      })
    ).kind,
    'insufficient',
  );
});
test('general help and reminders never start work from a saved mapping', async () => {
  for (const instruction of [
    '@lucid remind me to fix lucidity',
    '@lucid explain lucidity',
    '@lucid can you explain how to fix this',
  ]) {
    assert.equal(
      (
        await routeRepository(undefined, {
          ...input,
          instruction,
          hostedConsent: false,
          confirmedRepositoryId: 'lucidity',
        })
      ).kind,
      'general',
    );
  }
  assert.equal(
    (
      await routeRepository(client('general', 'r0'), {
        ...input,
        linkedRepositoryId: 'lucidity',
      })
    ).repositoryId,
    null,
  );
});
test('hosted context requires separate consent and contains no discussion history', async () => {
  let calls = 0;
  const stub = client('code', 'r1', (request) => {
    calls++;
    assert.deepEqual(Object.keys((request as { state: object }).state).sort(), [
      'confirmedExamples',
      'instruction',
      'repositories',
      'task',
    ]);
  });
  assert.equal(
    (await routeRepository(stub, { ...input, hostedConsent: false })).kind,
    'needs_consent',
  );
  assert.equal(calls, 0);
  assert.equal(
    (await routeRepository(stub, input)).repositoryId,
    'lucidity-docs',
  );
  assert.equal(calls, 1);
});
test('links precede associations only after coding intent and stay inside the current allowlist', async () => {
  const stub = client('code', 'r1');
  assert.equal(
    (
      await routeRepository(stub, {
        ...input,
        linkedRepositoryId: 'lucidity',
        confirmedRepositoryId: 'lucidity-docs',
      })
    ).repositoryId,
    'lucidity',
  );
  assert.equal(
    (
      await routeRepository(stub, {
        ...input,
        confirmedRepositoryId: 'lucidity',
      })
    ).method,
    'association',
  );
  assert.equal(
    (await routeRepository(stub, { ...input, linkedRepositoryId: 'removed' }))
      .kind,
    'insufficient',
  );
  assert.equal(
    (await routeRepository(client('code', 'r999'), input)).kind,
    'insufficient',
  );
  assert.equal(
    (await routeRepository(client('code', 'none'), input)).kind,
    'insufficient',
  );
});
test('candidate order is interpreted by identity, and outages do not guess or pretend cost is zero', async () => {
  const reordered = { ...input, candidates: [...input.candidates].reverse() };
  assert.equal(
    (await routeRepository(client('code', 'r0'), reordered)).repositoryId,
    'lucidity-docs',
  );
  const failed = await routeRepository(
    {
      evaluate: async () => ({
        ok: false,
        reason: 'unavailable',
        elapsedMs: 20,
      }),
    },
    input,
  );
  assert.equal(failed.kind, 'unavailable');
  assert.equal(failed.repositoryId, null);
  assert.equal(failed.costUsd, undefined);
  assert.equal(
    (await routeRepository(undefined, { ...input, candidates: [] })).kind,
    'insufficient',
  );
});
