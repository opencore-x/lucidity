export type DesktopPeer = 'sender' | 'observer';
type ReadPhase = 'beforeReplacement' | 'beforePeerReady' | 'afterPeerReady';
type Query = { lane: number; query: number; source: 'workbench' | 'verification'; phase: ReadPhase };
type HistoryOutcome = 'terminal' | 'no-terminal' | 'error';
type Point = { peer: DesktopPeer; ms: number } & (
  | { stage: 'runtimeReady' }
  | { stage: 'firstProjection'; lane: number }
  | ({ stage: 'historyRequest' } & Query)
  | ({ stage: 'historyResponse'; outcome: HistoryOutcome } & Query)
);

export class CrashTimeline {
  private points: Point[] = [];
  private pending = new Map<string, Query>();
  private omitted = 0;
  private nextQuery = 0;
  private start: number;
  private replacementStartedAt?: number;
  private readyPeers = new Set<DesktopPeer>();

  constructor(private clock: () => number, private limit = 256) {
    this.start = clock();
  }

  private append(point: Point) {
    if (this.points.length === this.limit) {
      this.omitted++;
      return false;
    }
    this.points.push(point);
    return true;
  }

  ready(peer: DesktopPeer) {
    this.readyPeers.add(peer);
    this.append({ peer, stage: 'runtimeReady', ms: this.clock() - this.start });
  }

  restarting() {
    this.replacementStartedAt = this.clock() - this.start;
  }

  projection(peer: DesktopPeer, lane: number) {
    this.append({ peer, stage: 'firstProjection', lane, ms: this.clock() - this.start });
  }

  request(peer: DesktopPeer, id: string, lane: number, source: Query['source']) {
    const phase: ReadPhase = this.replacementStartedAt === undefined ? 'beforeReplacement'
      : this.readyPeers.has(peer) ? 'afterPeerReady' : 'beforePeerReady';
    const query = { lane, query: ++this.nextQuery, source, phase };
    if (this.append({ peer, stage: 'historyRequest', ...query, ms: this.clock() - this.start }))
      this.pending.set(JSON.stringify([peer, id]), query);
  }

  response(peer: DesktopPeer, id: string, outcome: (lane: number) => HistoryOutcome) {
    const key = JSON.stringify([peer, id]);
    const query = this.pending.get(key);
    if (!query) return;
    this.pending.delete(key);
    this.append({ peer, stage: 'historyResponse', ...query, outcome: outcome(query.lane), ms: this.clock() - this.start });
  }

  snapshot() {
    const unansweredByPhase = { beforeReplacement: 0, beforePeerReady: 0, afterPeerReady: 0 };
    for (const query of this.pending.values()) unansweredByPhase[query.phase]++;
    return { points: this.points.slice(), omitted: this.omitted, unansweredTracedQueries: this.pending.size,
      unansweredByPhase, replacementStartedAt: this.replacementStartedAt };
  }
}
