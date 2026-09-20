import type { AutomationSnapshot } from '@lucidity/shared';

/** Polling must retain full reviewed output and not rewind the history cursor. */
export function mergeAutomationSnapshot(
  previous: AutomationSnapshot | null,
  snapshot: AutomationSnapshot,
  page: 'latest' | 'detail' | 'older'
): AutomationSnapshot {
  const runs = new Map(previous?.runs.map((run) => [run.id, run]));
  for (const run of snapshot.runs) {
    const saved = runs.get(run.id);
    runs.set(run.id, {
      ...saved,
      ...run,
      guidance: run.guidance ?? saved?.guidance,
      tasteDraft: run.tasteDraft ?? saved?.tasteDraft,
      designDraft: run.designDraft ?? saved?.designDraft,
      summary: saved?.summary.startsWith(run.summary) ? saved.summary : run.summary,
    });
  }
  const incoming = new Set(snapshot.runs.map((run) => run.id));
  return {
    ...snapshot,
    nextBefore:
      page === 'detail'
        ? previous?.nextBefore
        : page === 'latest' && previous?.nextBefore && snapshot.nextBefore
          ? [previous.nextBefore, snapshot.nextBefore].sort()[0]
          : snapshot.nextBefore,
    runs: [
      ...snapshot.runs.map((run) => runs.get(run.id)!),
      ...(previous?.runs ?? []).filter((run) => !incoming.has(run.id)),
    ]
      .slice(0, 100)
      .sort((a, b) => b.id.localeCompare(a.id)),
  };
}
