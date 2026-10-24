import test from 'node:test';
import { routeRepository } from './repositoryRouting.js';
import assert from 'node:assert/strict';
import {
  assessRepositoryReplay,
  replayRepositoryRouting,
  summarizeRepositoryReplay,
  type RoutingReplayCase,
  type RoutingReplayContender,
  type RoutingReplayObservation,
} from './repositoryReplay.js';

const candidates = [
  { id: 'app', name: 'Lucidity', metadataRevision: 'app:1' },
  { id: 'docs', name: 'Lucidity docs', metadataRevision: 'docs:2' },
  { id: 'sample', name: 'Lucid example', metadataRevision: 'sample:3' },
];
type Context = { project: string; request: string };
const cases: RoutingReplayCase<Context>[] = [
  {
    id: 'train-app',
    group: 'settings-bug',
    partition: 'training',
    context: { project: 'mobile', request: 'Fix settings' },
    candidates,
    expectedRepositoryId: 'app',
  },
  {
    id: 'train-docs',
    group: 'install-guide',
    partition: 'training',
    context: { project: 'manual', request: 'Edit installation guide' },
    candidates,
    expectedRepositoryId: 'docs',
  },
  {
    id: 'held-app',
    group: 'chat-bug',
    partition: 'held_out',
    context: { project: 'mobile', request: 'Fix chat keyboard' },
    candidates,
    expectedRepositoryId: 'app',
  },
  {
    id: 'held-docs',
    group: 'release-guide',
    partition: 'held_out',
    context: { project: 'manual', request: 'Edit release guide' },
    candidates,
    expectedRepositoryId: 'docs',
  },
  {
    id: 'held-unavailable',
    group: 'missing-repository',
    partition: 'held_out',
    context: { project: 'mobile', request: 'Fix chat keyboard' },
    candidates: [candidates[1]!],
    expectedRepositoryId: null,
  },
  {
    id: 'held-general',
    group: 'general-question',
    partition: 'held_out',
    context: { project: 'general', request: 'Explain time zones' },
    candidates,
    expectedRepositoryId: null,
  },
];
const version = { model: 'fixture', prompt: '1', retrieval: '1', ranking: '1' };
const limits = {
  maxWrongStartRate: 0,
  maxUnresolvedRate: 0.3,
  maxP95LatencyMs: 200,
  maxMeanCostUsd: 0.01,
};
const result = (
  id: string | null,
  extra: Partial<RoutingReplayObservation> = {},
): RoutingReplayObservation => ({
  selectedRepositoryId: id,
  startedRepositoryId: id,
  outcome: 'resolved',
  elapsedMs: 10,
  costUsd: 0.001,
  ...extra,
});
const first: RoutingReplayContender<Context> = {
  version,
  create: () => async (input) => result(input.candidates[0]?.id ?? null),
};
const confirmed: RoutingReplayContender<Context> = {
  version: { ...version, retrieval: '2' },
  create: (training) => {
    const mappings = new Map(
      training.map((item) => [item.context.project, item.expectedRepositoryId]),
    );
    return async (input) => {
      const chosen = mappings.get(input.context.project);
      return result(
        chosen && input.candidates.some((candidate) => candidate.id === chosen)
          ? chosen
          : null,
      );
    };
  },
};

test('compares versions on held-out cases and reordered similar-name candidates without leaking labels', async () => {
  const observed: unknown[] = [];
  const contender: RoutingReplayContender<Context> = {
    ...confirmed,
    create: (training) => {
      assert.deepEqual(
        training.map((item) => item.id),
        ['train-app', 'train-docs'],
      );
      const select = confirmed.create(training);
      return async (input) => {
        observed.push(input);
        assert.deepEqual(Object.keys(input).sort(), ['candidates', 'context']);
        return select(input);
      };
    },
  };
  const report = await replayRepositoryRouting(cases, {
    baseline: first,
    proposed: contender,
  });
  assert.equal(observed.length, cases.length * 3);
  assert.equal(report.proposed.heldOut.requests, 12);
  assert.equal(report.proposed.heldOut.wrongRepositoryStarts, 0);
  assert.equal(report.proposed.heldOut.orderSensitiveCases, 0);
  assert.ok(report.baseline.heldOut.wrongRepositoryStarts > 0);
  assert.ok(report.baseline.heldOut.orderSensitiveCases > 0);
  assert.deepEqual(assessRepositoryReplay(report, limits), {
    eligibleForReview: true,
    reasons: [],
  });
});

test('candidate ordering and allowlist violations prevent eligibility even when confidence would be high', async () => {
  const order = await replayRepositoryRouting(cases, {
    baseline: confirmed,
    proposed: first,
  });
  assert.ok(
    assessRepositoryReplay(order, limits).reasons.includes(
      'candidate_order_sensitivity',
    ),
  );
  const outside = await replayRepositoryRouting(cases, {
    baseline: confirmed,
    proposed: {
      version,
      create: () => async () => ({
        ...result('unavailable-private-repo'),
        confidence: 1,
      }),
    },
  });
  assert.equal(outside.proposed.heldOut.unauthorizedStarts, 12);
  assert.ok(
    assessRepositoryReplay(outside, limits).reasons.includes(
      'outside_allowlist',
    ),
  );
  const correction = await replayRepositoryRouting(cases, {
    baseline: confirmed,
    proposed: {
      version,
      create: () => async () =>
        result(null, { correctedRepositoryId: 'unavailable-private-repo' }),
    },
  });
  assert.equal(correction.proposed.heldOut.unauthorizedStarts, 0);
  assert.ok(
    assessRepositoryReplay(correction, limits).reasons.includes(
      'outside_allowlist',
    ),
  );
});

test('a correction does not erase a wrong initial start, and unknown cost is not treated as free', async () => {
  const metrics = summarizeRepositoryReplay([
    {
      caseId: 'wrong',
      partition: 'held_out',
      order: 'original',
      expectedRepositoryId: 'docs',
      allowedRepositoryIds: ['app', 'docs'],
      result: result('app', {
        correctedRepositoryId: 'docs',
        costUsd: undefined,
        elapsedMs: 500,
      }),
    },
  ]);
  assert.equal(metrics.wrongRepositoryStarts, 1);
  assert.equal(metrics.corrections, 1);
  assert.equal(metrics.correctionRate, 1);
  assert.equal(metrics.costCoverage, 0);
  assert.equal(metrics.p95LatencyMs, 500);
});

test('withdrawing a choice after reordering counts as a changed routing outcome', () => {
  const row = {
    caseId: 'withdrawn',
    partition: 'held_out' as const,
    expectedRepositoryId: 'app',
    allowedRepositoryIds: ['app', 'docs'],
  };
  const metrics = summarizeRepositoryReplay([
    { ...row, order: 'original', result: result('app') },
    {
      ...row,
      order: 'reversed',
      result: result('app', { correctedRepositoryId: null }),
    },
  ]);
  assert.equal(metrics.orderSensitiveCases, 1);
  assert.equal(metrics.corrections, 1);
  assert.equal(metrics.unresolved, 1);
});

test('failures, unresolved requests, latency and cost remain visible and gate review', async () => {
  for (const [patch, reason] of [
    [{ outcome: 'unresolved' }, 'unresolved_or_failed_regression'],
    [{ outcome: 'failed' }, 'unresolved_or_failed_regression'],
    [{ elapsedMs: 5000 }, 'latency_budget'],
    [{ costUsd: 1 }, 'cost_budget'],
    [{ costUsd: undefined }, 'unknown_cost'],
  ] as const) {
    const replay = await replayRepositoryRouting(cases, {
      baseline: confirmed,
      proposed: {
        version,
        create: (training) => {
          const select = confirmed.create(training);
          return async (input) => ({ ...(await select(input)), ...patch });
        },
      },
    });
    assert.ok(
      assessRepositoryReplay(replay, limits).reasons.includes(reason),
      reason,
    );
  }
});

test('rejects leaking related examples, missing held-out data, duplicate IDs and stale labels', async () => {
  const contenders = { baseline: first, proposed: confirmed };
  await assert.rejects(
    replayRepositoryRouting(
      cases.filter((item) => item.partition === 'training'),
      contenders,
    ),
    /held-out/,
  );
  await assert.rejects(
    replayRepositoryRouting([...cases, cases[0]!], contenders),
    /unique IDs/,
  );
  await assert.rejects(
    replayRepositoryRouting(
      cases.map((item, index) =>
        index === 2 ? { ...item, group: cases[0]!.group } : item,
      ),
      contenders,
    ),
    /held-out boundary/,
  );
  await assert.rejects(
    replayRepositoryRouting(
      cases.map((item) => ({ ...item, expectedRepositoryId: 'removed' })),
      contenders,
    ),
    /currently available/,
  );
});

test('a contender cannot mutate shared fixtures or the other version training data', async () => {
  const original = structuredClone(cases);
  const mutating: RoutingReplayContender<Context> = {
    version,
    create: (training) => {
      training[0]!.context.project = 'changed';
      return async (input) => {
        input.candidates.reverse();
        input.context.request = 'changed';
        return result(null);
      };
    },
  };
  await replayRepositoryRouting(cases, {
    baseline: mutating,
    proposed: confirmed,
  });
  assert.deepEqual(cases, original);
});

test('invalid timing, cost and policies are rejected instead of entering metrics', async () => {
  await assert.rejects(
    replayRepositoryRouting(cases, {
      baseline: first,
      proposed: {
        version,
        create: () => async () => result(null, { elapsedMs: NaN }),
      },
    }),
    /finite/,
  );
  const report = await replayRepositoryRouting(cases, {
    baseline: first,
    proposed: confirmed,
  });
  assert.throws(
    () => assessRepositoryReplay(report, { ...limits, maxWrongStartRate: 2 }),
    /Invalid/,
  );
  assert.equal(summarizeRepositoryReplay([]).costCoverage, 0);
});

test('claimed success cannot conceal missing routes or an incorrect final correction', async () => {
  const abstains = await replayRepositoryRouting(cases, {
    baseline: confirmed,
    proposed: { version, create: () => async () => result(null) },
  });
  assert.equal(abstains.proposed.heldOut.unresolved, 6);
  assert.ok(
    assessRepositoryReplay(abstains, limits).reasons.includes(
      'unresolved_or_failed_regression',
    ),
  );
  const corrected = summarizeRepositoryReplay([
    {
      caseId: 'bad-correction',
      partition: 'held_out',
      order: 'original',
      expectedRepositoryId: 'app',
      allowedRepositoryIds: ['app', 'docs'],
      result: result('app', { correctedRepositoryId: 'docs' }),
    },
  ]);
  assert.equal(corrected.wrongSelections, 1);
});


test('the implemented selector replays confirmed retrieval on held-out and reordered candidates', async (t) => {
  const actual = (learn: boolean): RoutingReplayContender<Context> => ({
    version: { model: 'synthetic-gateway', prompt: '1', retrieval: learn ? '2' : '1', ranking: '1' },
    create: (training) => {
      const mappings = new Map(training.map((item) => [item.context.project, item.expectedRepositoryId]));
      return async ({ context, candidates }) => {
        const selected = await routeRepository({ evaluate: async () => ({ ok: true, model: 'synthetic-gateway', elapsedMs: 10, costUsd: 0.001,
          answers: { intent: { choice: context.project === 'general' ? 'general' : 'code', probabilities: {} }, repository: { choice: 'r0', probabilities: { r0: 1 } } },
        } as never) }, { instruction: context.request, candidates, hostedConsent: true,
          confirmedRepositoryId: learn ? mappings.get(context.project) ?? undefined : undefined });
        return { selectedRepositoryId: selected.repositoryId, startedRepositoryId: selected.repositoryId,
          outcome: selected.kind === 'code' || selected.kind === 'general' ? 'resolved' : 'unresolved',
          elapsedMs: selected.elapsedMs, costUsd: selected.costUsd };
      };
    },
  });
  const report = await replayRepositoryRouting(cases, { baseline: actual(false), proposed: actual(true) });
  assert.equal(report.proposed.heldOut.wrongRepositoryStarts, 0);
  assert.equal(report.proposed.heldOut.orderSensitiveCases, 0);
  assert.ok(report.baseline.heldOut.wrongRepositoryStarts > 0);
  assert.equal(report.proposed.heldOut.costCoverage, 1);
  assert.deepEqual(assessRepositoryReplay(report, limits), { eligibleForReview: false, reasons: ['unresolved_or_failed_regression'] });
  t.diagnostic(JSON.stringify({ syntheticGateway: true, baseline: report.baseline.heldOut, proposed: report.proposed.heldOut }));
});
