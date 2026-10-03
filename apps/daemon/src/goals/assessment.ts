import {
  goalReferenceKey,
  type GoalCandidate,
  type GoalCheck,
  type GoalDetail,
  type GoalEvidence,
} from '@lucidity/shared';

function bounded<T>(items: T[], characters: number, count: number): T[] {
  const result: T[] = [];
  let used = 2;
  for (const item of items) {
    const size = JSON.stringify(item).length + 1;
    if (result.length >= count || used + size > characters) break;
    result.push(item);
    used += size;
  }
  return result;
}

/** Keep stored evidence intact; send a bounded, explicitly partial view to the model. */
export function goalAssessmentInput(input: {
  detail: GoalDetail;
  period: Pick<GoalCheck, 'cadence' | 'key' | 'start' | 'end'>;
  sources: GoalCandidate[];
  evidence: GoalEvidence[];
  complete: boolean;
}) {
  const { detail, period, complete } = input;
  const direct = new Set(
    detail.links
      .filter((link) => link.state === 'active')
      .map(goalReferenceKey),
  );
  const dated = new Set(
    input.evidence.map((item) => goalReferenceKey(item.reference)),
  );
  const priority = (source: GoalCandidate) =>
    direct.has(goalReferenceKey(source))
      ? 0
      : dated.has(goalReferenceKey(source))
        ? 1
        : 2;
  const sources = bounded(
    [...input.sources]
      .sort(
        (a, b) =>
          priority(a) - priority(b) ||
          (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
      )
      .map((source) => ({
        ...source,
        title: source.title.slice(0, 240),
        description: source.description?.slice(0, 600) ?? null,
      })),
    30_000,
    100,
  );
  const evidence = bounded(
    [...input.evidence]
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((item) => ({ ...item, title: item.title?.slice(0, 240) ?? null })),
    15_000,
    100,
  );
  const priorChecks = bounded(
    detail.checks.slice(0, 14).map((check) => ({
      key: check.key,
      cadence: check.cadence,
      start: check.start,
      end: check.end,
      signal: check.signal,
      summary: check.summary.slice(0, 400),
      timeframe: check.timeframe,
    })),
    6_000,
    14,
  );
  const allNotes = detail.links.filter(
    (link) => link.kind === 'note' && link.state === 'active',
  );
  const notes = bounded(
    allNotes.map(({ kind, id }) => ({ kind, id })),
    3_000,
    40,
  );
  return {
    goal: detail.goal,
    period,
    sources,
    notes,
    evidence,
    priorChecks,
    complete,
    coverage: {
      sources: { provided: sources.length, total: input.sources.length },
      evidence: { provided: evidence.length, total: input.evidence.length },
      priorChecks: {
        provided: priorChecks.length,
        total: detail.checks.length,
      },
      notes: { provided: notes.length, total: allNotes.length },
      descriptionsAreExcerpts: true,
    },
  };
}
