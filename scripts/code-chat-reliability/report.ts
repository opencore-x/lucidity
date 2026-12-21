export type Mark = { id: string; stage: string; ms: number; originMs?: number; process?: string };

export function statusStage(target: string, delivery?: { requestId?: unknown; state?: unknown }) {
  if (delivery?.requestId !== target) return 'statusUnknown';
  switch (delivery.state) {
    case 'accepted': return 'statusAccepted';
    case 'missing': return 'statusMissing';
    case 'unavailable': return 'statusUnavailable';
    default: return 'statusUnknown';
  }
}

function summarize(values: number[]) {
  values.sort((a, b) => a - b);
  const percentile = (p: number) => values.length ? +values[Math.ceil(values.length * p) - 1]!.toFixed(2) : null;
  return { n: values.length, p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99) };
}

export function report(marks: Mark[], settings: object) {
  const byStage = (stage: string) => marks.filter(mark => mark.stage === stage);
  const requests = new Map<string, Map<string, number[]>>();
  for (const { id, stage, ms } of marks) {
    if (!requests.has(id)) requests.set(id, new Map());
    const stages = requests.get(id)!;
    if (!stages.has(stage)) stages.set(stage, []);
    stages.get(stage)!.push(ms);
  }
  const pairs = [
    ['submit', 'saved'], ['saved', 'attempt'], ['submit', 'senderAck'],
    ['attempt', 'relayIngress'], ['relayIngress', 'relayForward'],
    ['attempt', 'acceptBegin'], ['acceptBegin', 'commit'], ['commit', 'senderAck'],
    ['statusCheck', 'statusAccepted'],
    ['commit', 'provider'], ['provider', 'deltaSaved'], ['deltaSaved', 'senderDelta'],
    ['submit', 'senderTerminal'], ['submit', 'observerTerminal'],
  ] as const;
  const attemptStages = new Set(['relayIngress', 'relayForward', 'acceptBegin']);
  const latency = Object.fromEntries(pairs.map(([from, to]) => {
    const values = [...requests.values()].flatMap(stages => {
      const start = stages.get(from), end = stages.get(to);
      // The wire traces carry a request ID across reconnects, with no attempt ID.
      // Omit transport and admission intervals that could span two attempts.
      if ((attemptStages.has(from) || attemptStages.has(to)) && stages.get('attempt')?.length !== 1) return [];
      if (start?.length !== 1 || end?.length !== 1) return [];
      return [end[0]! - start[0]!];
    });
    return [`${from}→${to}`, summarize(values)];
  }));
  const retried = [...requests.values()].filter(stages => (stages.get('attempt')?.length ?? 0) > 1);
  const recovery = {
    firstAttemptToRetry: summarize(retried.map(stages => {
      const [first, retry] = stages.get('attempt')!;
      return retry! - first!;
    })),
    firstAttemptToCommit: summarize(retried.flatMap(stages => {
      const commits = stages.get('commit');
      return commits?.length === 1 ? [commits[0]! - stages.get('attempt')![0]!] : [];
    })),
  };
  return { ...settings, turns: byStage('submit').length, attempts: byStage('attempt').length,
    retries: retried.reduce((total, stages) => total + stages.get('attempt')!.length - 1, 0),
    faultedTurns: new Set(marks.filter(mark =>
      ['dropped', 'beforeCommitPaused', 'lostAck', 'reviewRequired', 'staleCaptured'].includes(mark.stage))
      .map(mark => mark.id)).size,
    interruptedBeforeCommit: byStage('beforeCommitPaused').length,
    droppedBeforeAdmission: byStage('dropped').length,
    failedSubmissions: byStage('submit').filter(mark => !requests.get(mark.id)?.has('commit')).length,
    statusChecks: byStage('statusCheck').length, missingStatusReplies: byStage('statusMissing').length,
    unknownStatusReplies: byStage('statusUnknown').length, unavailableStatusReplies: byStage('statusUnavailable').length,
    mutedFrames: byStage('muted').length, completed: byStage('completed').length, reviewRequired: byStage('reviewRequired').length,
    providerCalls: byStage('provider').length, latency, recovery };
}
