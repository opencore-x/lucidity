export type DesktopPeer = 'sender' | 'observer';
type Query = { lane: number; query: number; source: 'workbench' | 'verification' };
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
    this.append({ peer, stage: 'runtimeReady', ms: this.clock() - this.start });
  }

  projection(peer: DesktopPeer, lane: number) {
    this.append({ peer, stage: 'firstProjection', lane, ms: this.clock() - this.start });
  }

  request(peer: DesktopPeer, id: string, lane: number, source: Query['source']) {
    const query = { lane, query: ++this.nextQuery, source };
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
    return { points: this.points.slice(), omitted: this.omitted, unansweredTracedQueries: this.pending.size };
  }
}
