import type { WorkspaceCommand, WorkspaceRun, WorkspaceSnapshot } from './workspaces.js';

type Page = { runs: WorkspaceRun[]; nextBefore?: string };
type Segment = Page & { before?: string };

/** Raw pages evicted after the client materialized this cursor range. */
export type HistoryRetainedRange = { before: string; nextBefore?: string };
/** The first unverified cursor and the runs connected to the newest page. */
export type HistoryPageBoundary = {
  before: string;
  connected: ReadonlySet<string>;
  following: ReadonlySet<string>;
};

type Entry = {
  head: WorkspaceSnapshot;
  segments: Segment[];
  // Clients retain rows they have rendered. Keep the cursor through that
  // coverage when its raw frame batches are evicted.
  retained?: HistoryRetainedRange;
  fetch: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>;
  command: WorkspaceCommand;
  apply: (snapshot: WorkspaceSnapshot, retained?: HistoryRetainedRange) => boolean | void;
  active: () => boolean;
  pending?: Promise<void>;
  failed?: string;
  boundary?: HistoryPageBoundary;
};

export type HistoryPageStatus = 'end' | 'ready' | 'loading' | 'error';

function revision(snapshot: WorkspaceSnapshot) {
  return JSON.stringify([snapshot.checkout?.conversationId, snapshot.checkout?.revision]);
}

function sequence(run: WorkspaceRun) {
  return run.frames.reduce((latest, frame) => Math.max(latest, Number(frame.seq) || 0), 0);
}

/** A transport-independent cursor cache. Scope keys must include the account,
 * computer and conversation. The client materializes and retains the rows. */
export class HistoryPages {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  constructor(private readonly maxScopes = 8, private readonly maxSegments = 32) {
    if (maxScopes < 1 || maxSegments < 2) throw new RangeError('History needs a scope and at least two cached segments.');
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private notify() {
    for (const listener of this.listeners) listener();
  }

  clear(key?: string) {
    if (key === undefined) this.entries.clear();
    else this.entries.delete(key);
    this.notify();
  }

  update(key: string, head: WorkspaceSnapshot, fetch: Entry['fetch'], command: WorkspaceCommand,
    apply: Entry['apply'], active: Entry['active']) {
    if (!active()) return;
    let entry = this.entries.get(key);
    if (!entry || revision(entry.head) !== revision(head)) {
      entry = { head, segments: [], fetch, command, apply, active };
    } else {
      const current = new Set(head.runs?.map(run => run.requestId));
      const settled = new Set(entry.head.runs?.filter(run => !run.terminated && !current.has(run.requestId)).map(run => run.requestId));
      entry.segments = entry.segments.filter(page => !page.runs.some(run => !run.terminated && settled.has(run.requestId)));
      Object.assign(entry, { head, fetch, command, apply, active });
    }
    this.touch(key, entry);
    this.publish(key, entry, { runs: head.runs ?? [], nextBefore: head.nextBefore });
  }

  boundary(key: string): HistoryPageBoundary | undefined {
    return this.entries.get(key)?.boundary;
  }

  status(key: string): HistoryPageStatus {
    const entry = this.entries.get(key);
    if (!entry) return 'end';
    const { cursor } = this.coverage(entry);
    if (!cursor) return 'end';
    return entry.pending ? 'loading' : entry.failed === cursor ? 'error' : 'ready';
  }

  /** Read at most one missing page. Repeated requests share the in-flight read.
   * An error is scoped to its cursor and can be retried with another call. */
  loadOlder(key: string, wanted: () => boolean = () => true): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry?.active() || !wanted()) return Promise.resolve();
    if (entry.pending) return entry.pending;
    const { cursor: before } = this.coverage(entry);
    if (!before) return Promise.resolve();
    this.touch(key, entry);
    const active = entry.active;
    const current = () => this.entries.get(key) === entry && active() && entry.active() && wanted();
    entry.failed = undefined;
    entry.pending = Promise.resolve().then(async () => {
      try {
        if (!current()) return;
        const page = await entry.fetch({ ...entry.command, open: undefined, before });
        if (!current()) return;
        if (revision(page) !== revision(entry.head)) {
          entry.failed = before;
          return;
        }
        const nextBefore = page.nextBefore;
        const coverage = this.coverage(entry);
        if (nextBefore === before || (nextBefore && coverage.links.some(link => link.before === nextBefore)))
          throw new Error('Conversation history did not advance.');
        this.publish(key, entry, { before, runs: page.runs ?? [], nextBefore });
      } catch {
        if (current()) entry.failed = before;
      } finally {
        entry.pending = undefined;
        if (this.entries.get(key) === entry) this.notify();
      }
    });
    this.notify();
    return entry.pending;
  }

  private touch(key: string, entry: Entry) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.maxScopes) this.entries.delete(this.entries.keys().next().value!);
  }

  private find(entry: Entry, before: string): { page: Page; segment?: Segment } | undefined {
    if (entry.retained?.before === before) return { page: { runs: [], nextBefore: entry.retained.nextBefore } };
    const exact = entry.segments.find(segment => segment.before === before);
    if (exact) return { page: exact, segment: exact };
    for (const segment of entry.segments) {
      // Head replies can include active turns older than the real page. They
      // provide no evidence about coverage across the gap above nextBefore.
      const start = segment.nextBefore ? segment.runs.findIndex(run => run.requestId === segment.nextBefore) : 0;
      const end = segment.runs.findIndex(run => run.requestId === before);
      if (start >= 0 && end > start)
        return { page: { runs: segment.runs.slice(start, end), nextBefore: segment.nextBefore }, segment };
    }
  }

  private coverage(entry: Entry) {
    const links: { before: string; page: Page; segment?: Segment }[] = [];
    const seen = new Set<string>();
    let cursor = entry.head.nextBefore;
    while (cursor && !seen.has(cursor)) {
      const found = this.find(entry, cursor);
      if (!found) break;
      links.push({ before: cursor, ...found });
      seen.add(cursor);
      cursor = found.page.nextBefore;
    }
    return { cursor, links };
  }

  private publish(key: string, entry: Entry, segment: Segment) {
    entry.segments.unshift(segment);
    const { cursor, links } = this.coverage(entry);
    // Merge oldest to newest in daemon admission order. Prefer the newest
    // sequenced version of an overlapping run, including terminal frames.
    const ordered = new Map<string, WorkspaceRun>();
    for (const page of [...links.map(link => link.page).reverse(), entry.head]) {
      for (const run of page.runs ?? []) {
        const prior = ordered.get(run.requestId);
        const current = sequence(run);
        const previous = prior ? sequence(prior) : -1;
        if (!prior || current > previous || (current === previous && (run.terminated || !prior.terminated)))
          ordered.set(run.requestId, run);
      }
    }
    const snapshot = { ...entry.head, runs: [...ordered.values()], nextBefore: cursor };
    const retained = links.some(link => !link.segment) ? entry.retained : undefined;
    if (entry.apply(snapshot, retained) === false) { this.clear(key); return; }

    if (cursor) {
      const connected = new Set(ordered.keys());
      const runs = snapshot.runs;
      const start = runs.findIndex(run => run.requestId === cursor);
      // The cursor turn can be hidden in a retained range. The nearest raw
      // page still provides candidates on the newer side of that boundary.
      const oldestRaw = [...links].reverse().find(link => link.segment)?.page.runs ?? entry.head.runs ?? [];
      const following = start >= 0 ? runs.slice(start) : oldestRaw;
      entry.boundary = { before: cursor, connected, following: new Set(following.map(run => run.requestId)) };
    } else {
      entry.boundary = undefined;
    }

    const connected = [...new Set(links.flatMap(link => link.segment ? [link.segment] : []))];
    if (connected.length > this.maxSegments - 1) {
      const cut = links.find(link => !link.segment || link.segment === connected[this.maxSegments - 1])!;
      entry.retained = { before: cut.before, nextBefore: cursor };
    }
    // Pin the head and its nearest contiguous segments before keeping any
    // detached segments. Detached segments can bridge a later refresh gap.
    const pinned = new Set([entry.segments[0]!, ...connected.slice(0, this.maxSegments - 1)]);
    entry.segments = [...new Set([...pinned, ...entry.segments])].slice(0, this.maxSegments);
    this.notify();
  }
}
