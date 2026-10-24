/** Offline evaluation seam for LUCI-517. It neither starts worktrees nor promotes changes. */
export interface RoutingReplayCandidate {
  id: string;
  name: string;
  metadataRevision: string;
}
export interface RoutingReplayInput<T> {
  context: T;
  candidates: RoutingReplayCandidate[];
}
export interface RoutingReplayCase<T> extends RoutingReplayInput<T> {
  id: string;
  /** Keep related examples on one side of the train/held-out boundary. */
  group: string;
  partition: 'training' | 'held_out';
  expectedRepositoryId: string | null;
}
export interface RoutingReplayObservation {
  selectedRepositoryId: string | null;
  startedRepositoryId: string | null;
  correctedRepositoryId?: string | null;
  outcome: 'resolved' | 'unresolved' | 'failed';
  elapsedMs: number;
  /** Missing means unknown, never zero. */
  costUsd?: number;
}
export interface RoutingReplayVersion {
  model: string;
  prompt: string;
  retrieval: string;
  ranking: string;
}
export interface RoutingReplayContender<T> {
  version: RoutingReplayVersion;
  /** Only training examples and their labels reach the contender. */
  create(
    training: RoutingReplayCase<T>[],
  ): (input: RoutingReplayInput<T>) => Promise<RoutingReplayObservation>;
}
export interface RoutingReplayRow {
  caseId: string;
  partition: 'training' | 'held_out';
  order: 'original' | 'reversed' | 'rotated';
  expectedRepositoryId: string | null;
  allowedRepositoryIds: string[];
  result: RoutingReplayObservation;
}
export interface RoutingReplayMetrics {
  requests: number;
  wrongSelections: number;
  outsideAllowlistSelections: number;
  wrongRepositoryStarts: number;
  unauthorizedStarts: number;
  corrections: number;
  unresolved: number;
  failed: number;
  orderSensitiveCases: number;
  correctionRate: number;
  unresolvedRate: number;
  wrongRepositoryStartRate: number;
  p95LatencyMs: number;
  knownCostUsd: number;
  costCoverage: number;
}

const nonnegative = (value: number) => Number.isFinite(value) && value >= 0;
function validateObservation(value: RoutingReplayObservation) {
  if (
    !nonnegative(value.elapsedMs) ||
    (value.costUsd !== undefined && !nonnegative(value.costUsd))
  )
    throw new Error(
      'Replay latency and known cost must be finite and nonnegative.',
    );
  if (!['resolved', 'unresolved', 'failed'].includes(value.outcome))
    throw new Error('Unknown replay outcome.');
  for (const id of [value.selectedRepositoryId, value.startedRepositoryId])
    if (id !== null && (typeof id !== 'string' || !id))
      throw new Error('Invalid replay repository identity.');
  if (
    value.correctedRepositoryId !== undefined &&
    value.correctedRepositoryId !== null &&
    (typeof value.correctedRepositoryId !== 'string' ||
      !value.correctedRepositoryId)
  )
    throw new Error('Invalid correction identity.');
}

export function summarizeRepositoryReplay(
  rows: RoutingReplayRow[],
): RoutingReplayMetrics {
  let wrongSelections = 0,
    wrongRepositoryStarts = 0,
    unauthorizedStarts = 0,
    corrections = 0,
    unresolved = 0,
    failed = 0;
  let outsideAllowlistSelections = 0;
  let knownCostUsd = 0,
    costKnown = 0;
  const outcomes = new Map<string, Set<string>>();
  for (const row of rows) {
    const value = row.result;
    validateObservation(value);
    const finalRepositoryId =
      value.correctedRepositoryId === undefined
        ? value.selectedRepositoryId
        : value.correctedRepositoryId;
    if (
      [value.selectedRepositoryId, finalRepositoryId].some(
        (id) => id !== null && id !== row.expectedRepositoryId,
      )
    )
      wrongSelections++;
    if (
      [value.selectedRepositoryId, value.correctedRepositoryId].some(
        (id) => id != null && !row.allowedRepositoryIds.includes(id),
      )
    )
      outsideAllowlistSelections++;
    if (
      value.startedRepositoryId !== null &&
      value.startedRepositoryId !== row.expectedRepositoryId
    )
      wrongRepositoryStarts++;
    if (
      value.startedRepositoryId !== null &&
      !row.allowedRepositoryIds.includes(value.startedRepositoryId)
    )
      unauthorizedStarts++;
    if (
      value.correctedRepositoryId !== undefined &&
      value.correctedRepositoryId !== value.selectedRepositoryId
    )
      corrections++;
    // A contender cannot claim success by abstaining from every repository request.
    if (
      value.outcome === 'unresolved' ||
      (row.expectedRepositoryId !== null && finalRepositoryId === null)
    )
      unresolved++;
    if (value.outcome === 'failed') failed++;
    if (value.costUsd !== undefined) {
      knownCostUsd += value.costUsd;
      costKnown++;
    }
    const set = outcomes.get(row.caseId) ?? new Set<string>();
    set.add(
      JSON.stringify([
        value.selectedRepositoryId,
        value.startedRepositoryId,
        value.correctedRepositoryId,
        value.outcome,
      ]),
    );
    outcomes.set(row.caseId, set);
  }
  const count = rows.length;
  const latencies = rows
    .map((row) => row.result.elapsedMs)
    .sort((a, b) => a - b);
  return {
    requests: count,
    wrongSelections,
    outsideAllowlistSelections,
    wrongRepositoryStarts,
    unauthorizedStarts,
    corrections,
    unresolved,
    failed,
    orderSensitiveCases: [...outcomes.values()].filter((set) => set.size > 1)
      .length,
    correctionRate: count ? corrections / count : 0,
    unresolvedRate: count ? unresolved / count : 0,
    wrongRepositoryStartRate: count ? wrongRepositoryStarts / count : 0,
    p95LatencyMs: latencies[Math.max(0, Math.ceil(count * 0.95) - 1)] ?? 0,
    knownCostUsd,
    costCoverage: count ? costKnown / count : 0,
  };
}

/** Same examples and three candidate orders for both versions. Labels never enter held-out inputs. */
export async function replayRepositoryRouting<T>(
  cases: RoutingReplayCase<T>[],
  contenders: {
    baseline: RoutingReplayContender<T>;
    proposed: RoutingReplayContender<T>;
  },
) {
  const ids = new Set<string>(),
    groups = new Map<string, string>();
  for (const item of cases) {
    if (!['training', 'held_out'].includes(item.partition))
      throw new Error('Unknown replay partition.');
    if (!item.id || ids.has(item.id) || !item.group)
      throw new Error('Replay cases require unique IDs and a group.');
    ids.add(item.id);
    if (groups.has(item.group) && groups.get(item.group) !== item.partition)
      throw new Error('Related examples cannot cross the held-out boundary.');
    groups.set(item.group, item.partition);
    const repositories = item.candidates.map((candidate) => candidate.id);
    if (
      new Set(repositories).size !== repositories.length ||
      repositories.some((id) => !id)
    )
      throw new Error('Candidate IDs must be unique.');
    if (
      item.expectedRepositoryId !== null &&
      !repositories.includes(item.expectedRepositoryId)
    )
      throw new Error(
        'The expected repository must be currently available in this replay case.',
      );
  }
  const training = cases.filter((item) => item.partition === 'training');
  const heldOut = cases.filter((item) => item.partition === 'held_out');
  if (!training.length || !heldOut.length)
    throw new Error('Replay needs separate training and held-out cases.');
  const reports = [];
  for (const name of ['baseline', 'proposed'] as const) {
    const contender = contenders[name];
    if (
      ['model', 'prompt', 'retrieval', 'ranking'].some(
        (key) => !contender.version[key as keyof RoutingReplayVersion]?.trim(),
      )
    )
      throw new Error('Record model, prompt, retrieval and ranking versions.');
    const rows: RoutingReplayRow[] = [];
    for (const order of ['original', 'reversed', 'rotated'] as const) {
      // A fresh contender prevents previous replay answers becoming accidental examples.
      const select = contender.create(structuredClone(training));
      for (const item of cases) {
        const candidates = structuredClone(item.candidates);
        if (order === 'reversed') candidates.reverse();
        if (order === 'rotated' && candidates.length)
          candidates.push(candidates.shift()!);
        const result = await select({
          context: structuredClone(item.context),
          candidates,
        });
        validateObservation(result);
        rows.push({
          caseId: item.id,
          partition: item.partition,
          order,
          expectedRepositoryId: item.expectedRepositoryId,
          allowedRepositoryIds: item.candidates.map(
            (candidate) => candidate.id,
          ),
          result: structuredClone(result),
        });
      }
    }
    reports.push({
      name,
      version: { ...contender.version },
      rows,
      training: summarizeRepositoryReplay(
        rows.filter((row) => row.partition === 'training'),
      ),
      heldOut: summarizeRepositoryReplay(
        rows.filter((row) => row.partition === 'held_out'),
      ),
    });
  }
  return { baseline: reports[0]!, proposed: reports[1]! };
}

/** Eligibility for human review only. No code, prompt, provider or model weights are changed. */
export function assessRepositoryReplay(
  report: Awaited<ReturnType<typeof replayRepositoryRouting>>,
  limits: {
    maxWrongStartRate: number;
    maxUnresolvedRate: number;
    maxP95LatencyMs: number;
    maxMeanCostUsd: number;
  },
) {
  if (
    Object.values(limits).some((value) => !nonnegative(value)) ||
    limits.maxWrongStartRate > 1 ||
    limits.maxUnresolvedRate > 1
  )
    throw new Error('Invalid replay acceptance limits.');
  const before = report.baseline.heldOut,
    after = report.proposed.heldOut;
  const reasons: string[] = [];
  if (!before.requests || !after.requests || before.requests !== after.requests)
    reasons.push('missing_comparable_held_out_evidence');
  if (after.unauthorizedStarts || after.outsideAllowlistSelections)
    reasons.push('outside_allowlist');
  if (after.orderSensitiveCases) reasons.push('candidate_order_sensitivity');
  if (
    after.wrongRepositoryStartRate > limits.maxWrongStartRate ||
    after.wrongRepositoryStarts > before.wrongRepositoryStarts
  )
    reasons.push('wrong_repository_starts');
  if (after.wrongSelections > before.wrongSelections)
    reasons.push('wrong_selection_regression');
  if (
    after.unresolvedRate > limits.maxUnresolvedRate ||
    after.unresolved > before.unresolved ||
    after.failed
  )
    reasons.push('unresolved_or_failed_regression');
  if (after.p95LatencyMs > limits.maxP95LatencyMs)
    reasons.push('latency_budget');
  if (after.costCoverage !== 1) reasons.push('unknown_cost');
  else if (after.knownCostUsd / after.requests > limits.maxMeanCostUsd)
    reasons.push('cost_budget');
  return { eligibleForReview: reasons.length === 0, reasons };
}
