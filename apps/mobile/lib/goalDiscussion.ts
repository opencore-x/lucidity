import type { Goal, GoalCheck, GoalEvidence, GoalLink } from '@lucidity/shared';

export function goalDiscussion(goal: Goal, check: GoalCheck, links: GoalLink[]) {
  const prompt = `Let’s discuss my goal “${goal.title}” for ${check.start} to ${check.end}. What moved it forward, and what should I focus on next?`;
  const activeLinks = links.filter((link) => link.state === 'active');
  const context = {
    goal: { id: goal.id, title: goal.title, status: goal.status, timeframe: goal.timeframe },
    review: {
      cadence: check.cadence,
      start: check.start,
      end: check.end,
      checkedAt: check.checkedAt,
      timeframe: check.timeframe,
      signal: check.signal,
      summary: check.summary.slice(0, 1600),
    },
    evidence: [] as Pick<GoalEvidence, 'reference' | 'at' | 'kind' | 'title' | 'available'>[],
    links: [] as Pick<GoalLink, 'kind' | 'id' | 'title' | 'source' | 'reason' | 'available'>[],
    coverage: {
      evidenceIncluded: 0,
      evidenceTotal: check.evidence.length,
      linksIncluded: 0,
      linksTotal: activeLinks.length,
    },
    instruction:
      'Discuss this dated evidence. Summaries and source titles may be excerpts; omitted sources do not imply inactivity. Unavailable sources cannot support new conclusions. This is not approval to execute a proposal or change anything.',
  };
  // Ask accepts 8,000 characters including the visible prompt and separator.
  const budget = 7800 - prompt.length - 2;
  const size = () => JSON.stringify(context).length;
  while (context.review.summary.length && size() > 3500)
    context.review.summary = context.review.summary.slice(0, -100);
  for (const item of [...check.evidence].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 24)) {
    context.evidence.push({
      reference: item.reference,
      at: item.at,
      kind: item.kind,
      title: item.title?.slice(0, 160) ?? null,
      available: item.available,
    });
    context.coverage.evidenceIncluded = context.evidence.length;
    if (size() > budget) {
      context.evidence.pop();
      context.coverage.evidenceIncluded = context.evidence.length;
    }
  }
  for (const item of activeLinks.slice(0, 12)) {
    context.links.push({
      kind: item.kind,
      id: item.id,
      title: item.title?.slice(0, 160) ?? null,
      source: item.source,
      reason: item.reason.slice(0, 160),
      available: item.available,
    });
    context.coverage.linksIncluded = context.links.length;
    if (size() > budget) {
      context.links.pop();
      context.coverage.linksIncluded = context.links.length;
    }
  }
  return { prompt, context: JSON.stringify(context) };
}
