import { spawnSync } from 'node:child_process';
import type { RuntimeStore } from '../runtimeStore.js';

export const DEFAULT_AGENT_EXCHANGE_BUDGET_MS = 30 * 60_000;
const bucket = 'agent-exchange-policy';

const stopText = {
  stalled: 'Three consecutive rounds made no measurable progress.',
  repeated: 'The same observed failure repeated without a change in approach.',
  cycle: 'The exchange returned to repository content it already visited.',
  budget: 'The exchange exhausted its active execution time budget.',
  interrupted: 'The exchange was cancelled or interrupted.',
  completed: 'The exchange finished its authorized work.',
  blocked: 'The exchange is blocked and needs human direction.',
  approval: 'The next step requires human approval.',
};
export type ExchangeStop = keyof typeof stopText;
export function exchangeStopMessage(stop: ExchangeStop) {
  return stopText[stop];
}

type State = {
  round: number;
  limitMs: number;
  usedMs: number;
  active: number;
  stalledRounds: number;
  stop?: ExchangeStop;
  visited: string[];
  failures: string[];
  lastFailure?: string;
};

export type ExchangeStatus = { round: number; remainingMs: number; limitMs: number; stalledRounds: number;
  stop?: ExchangeStop; reason?: string };

export type ExchangeEvidence = { participant: string; before?: string; after?: string; failure?: string };

export function exchangeTree(path: string) {
  // A tree identifies committed content. Commit IDs, messages and timestamps have no effect.
  const result = spawnSync('git', ['-C', path, 'rev-parse', '--verify', 'HEAD^{tree}'],
    { encoding: 'utf8', timeout: 1500, maxBuffer: 1024, windowsHide: true });
  const tree = result.stdout?.trim();
  return result.status === 0 && /^[a-f0-9]{40,64}$/.test(tree) ? tree : undefined;
}

/** Charge elapsed time while at least one scoped automatic turn is executing. A
 * persisted active marker from a dead process closes the exchange for review. */
export class ExchangeGuard {
  private readonly started = new Map<string, number>();
  constructor(private readonly store: RuntimeStore, private readonly limitMs = DEFAULT_AGENT_EXCHANGE_BUDGET_MS,
    private readonly now = () => performance.now()) {}

  private state(id: string, legacyRound = 1): State {
    return this.store.get<State>(bucket, id) ?? {
      round: Math.max(legacyRound, this.store.get<number>('agent-exchanges', id) ?? 0),
      limitMs: this.limitMs, usedMs: 0, active: 0, stalledRounds: 0, visited: [], failures: [],
    };
  }

  private remaining(id: string, state: State) {
    const start = this.started.get(id);
    return Math.max(0, state.limitMs - state.usedMs - (start === undefined ? 0 : Math.max(0, this.now() - start)));
  }

  status(id: string, legacyRound?: number): ExchangeStatus {
    const state = this.state(id, legacyRound);
    const remainingMs = this.remaining(id, state);
    const stop = state.stop ?? (state.active && !this.started.has(id) ? 'interrupted' :
      remainingMs <= 0 ? 'budget' : undefined);
    return { round: state.round, remainingMs: Math.floor(remainingMs), limitMs: state.limitMs,
      stalledRounds: state.stalledRounds, ...(stop ? { stop, reason: exchangeStopMessage(stop) } : {}) };
  }

  /** The stop that applies to the batch's own queue-empty check after the coordinator closed the
   * exchange as completed. The exchange stays closed. The check still needs time left and no
   * outstanding execution from a process that died. */
  closingStatus(id: string, legacyRound?: number): ExchangeStatus {
    const status = this.status(id, legacyRound);
    if (status.stop !== 'completed') return status;
    const state = this.state(id, legacyRound);
    const stop = state.active && !this.started.has(id) ? 'interrupted' as const
      : this.remaining(id, state) <= 0 ? 'budget' as const : undefined;
    const { stop: _stop, reason: _reason, ...open } = status;
    return stop ? { ...open, stop, reason: exchangeStopMessage(stop) } : open;
  }

  /** Runs in the same SQLite transaction as the request and queue admission. */
  admit(id: string, round: number, parentTurn?: string) {
    const state = this.state(id, round === 1 ? 0 : round - 1);
    if (parentTurn) {
      this.assertSend(id, parentTurn, round - 1);
      if (round !== state.round + 1) throw new Error('The exchange advanced. Read the current reply before following up.');
      this.store.set('agent-exchange-follow-up', parentTurn, id);
    }
    this.store.set(bucket, id, { ...state, round });
  }

  assertSend(id: string, parentTurn: string, legacyRound?: number) {
    const status = this.status(id, legacyRound);
    if (status.stop) throw new Error(status.reason);
    if (this.store.get('agent-exchange-follow-up', parentTurn))
      throw new Error('This automatic turn already sent its one follow-up.');
    return status.round + 1;
  }

  stop(id: string, reason: ExchangeStop, legacyRound?: number) {
    const state = this.state(id, legacyRound);
    if (!state.stop) this.store.set(bucket, id, { ...state, stop: this.status(id, legacyRound).stop ?? reason });
  }

  start(id: string, legacyRound?: number, closing = false) {
    const status = closing ? this.closingStatus(id, legacyRound) : this.status(id, legacyRound);
    if (status.stop) {
      this.stop(id, status.stop, legacyRound);
      throw new Error(status.reason);
    }
    const state = this.state(id, legacyRound);
    this.store.set(bucket, id, { ...state, active: state.active + 1 });
    if (!state.active) this.started.set(id, this.now());
    return Math.max(1, status.remainingMs);
  }

  end(id: string) {
    const started = this.started.get(id);
    if (started === undefined) return;
    const state = this.state(id);
    if (state.active > 1) {
      this.store.set(bucket, id, { ...state, active: state.active - 1 });
      return;
    }
    const usedMs = state.usedMs + Math.max(0, this.now() - started);
    const stop = state.stop ?? (usedMs >= state.limitMs ? 'budget' : undefined);
    this.store.set(bucket, id, { ...state, active: 0, usedMs, stop });
    this.started.delete(id);
  }

  recordRound(id: string, requestId: string, legacyRound: number, evidence: ExchangeEvidence[] = [], interruption?: ExchangeStop) {
    this.store.transaction(() => {
      if (this.store.get('agent-exchange-result', requestId)) return;
      const state = this.state(id, legacyRound);
      const stop = this.status(id, legacyRound).stop ?? interruption;
      if (stop) state.stop = stop;
      else this.recordProgress(state, evidence);
      this.store.set(bucket, id, state);
      this.store.set('agent-exchange-result', requestId, id);
    });
  }

  private recordProgress(state: State, evidence: ExchangeEvidence[]) {
    const visited = new Set(state.visited);
    let progressed = false;
    let repeated = false;
    const observedFailures: string[] = [];
    for (const observation of evidence) {
      const { participant } = observation;
      const before = observation.before && `${participant}:${observation.before}`;
      const after = observation.after && `${participant}:${observation.after}`;
      const changed = !!(before && after && before !== after);
      if (before) visited.add(before);
      if (changed && visited.has(after)) {
        state.stop = 'cycle';
        return;
      }
      if (after) visited.add(after);
      progressed ||= changed;
      if (!observation.failure) continue;
      const failure = `${participant}:${observation.after ?? ''}:${observation.failure}`;
      observedFailures.push(failure);
      if (!state.failures.includes(failure)) {
        state.failures.push(failure);
        progressed = true;
      }
      // A matching tool name does not establish that two different commands failed for the same reason.
      if (observation.failure.startsWith('provider:') && failure === state.lastFailure) repeated = true;
    }
    state.visited = [...visited];
    if (repeated && !progressed) {
      state.stop = 'repeated';
      return;
    }
    state.lastFailure = observedFailures.at(-1);
    state.stalledRounds = progressed ? 0 : state.stalledRounds + 1;
    if (state.stalledRounds >= 3) state.stop = 'stalled';
  }
}
