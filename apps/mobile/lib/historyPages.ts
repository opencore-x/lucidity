import type { WorkspaceCommand, WorkspaceRun, WorkspaceSnapshot } from '@lucidity/shared';

type Page = { runs: WorkspaceRun[]; nextBefore?: string };
type Entry = {
  head: WorkspaceSnapshot;
  pages: Map<string, Page>;
  fetch: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>;
  command: WorkspaceCommand;
  apply: (snapshot: WorkspaceSnapshot) => boolean | void;
  active: () => boolean;
  pending?: Promise<void>;
};

/** Head reads finish independently of backfill. Cached cursor links let later
 * heads join the loaded archive without downloading it again. */
export class HistoryPages {
  private entries = new Map<string, Entry>();

  update(key: string, head: WorkspaceSnapshot, fetch: Entry['fetch'], command: WorkspaceCommand,
    apply: Entry['apply'], active: Entry['active']) {
    if (!active()) return;
    let entry = this.entries.get(key);
    if (!entry || entry.head.checkout?.revision !== head.checkout?.revision) {
      entry = { head, pages: new Map(), fetch, command, apply, active };
      this.entries.set(key, entry);
    } else {
      const current = new Set(head.runs?.map(run => run.requestId));
      const settled = new Set(entry.head.runs?.filter(run => !run.terminated && !current.has(run.requestId)).map(run => run.requestId));
      for (const [cursor, page] of entry.pages) {
        if (page.runs.some(run => settled.has(run.requestId))) entry.pages.delete(cursor);
      }
      Object.assign(entry, { head, fetch, command, apply, active });
    }
    this.cache(entry, head);
    if (!this.publish(key, entry)) return;
    if (!entry.pending) {
      const current = entry;
      current.pending = this.backfill(key, current).catch(() => {
        // Keep the successful head and cursor. The next refresh retries this read.
      }).finally(() => { current.pending = undefined; });
    }
  }

  private cache(entry: Entry, page: Pick<WorkspaceSnapshot, 'runs' | 'nextBefore'>, before?: string) {
    const runs = page.runs ?? [];
    if (before) entry.pages.set(before, { runs, nextBefore: page.nextBefore });
    // Head replies can include old active turns ahead of the actual page. They
    // are not evidence that the gap between that turn and this page was read.
    const start = page.nextBefore ? runs.findIndex(run => run.requestId === page.nextBefore) : 0;
    if (start < 0) return;
    for (let i = start; i < runs.length; i++) {
      if (runs[i]!.requestId === page.nextBefore) continue;
      entry.pages.set(runs[i]!.requestId, { runs: runs.slice(start, i), nextBefore: page.nextBefore });
    }
  }

  private snapshot(entry: Entry): WorkspaceSnapshot {
    let runs = [...(entry.head.runs ?? [])], cursor = entry.head.nextBefore;
    const visited = new Set<string>();
    while (cursor && entry.pages.has(cursor)) {
      if (visited.has(cursor)) throw new Error('Conversation history did not advance.');
      visited.add(cursor);
      const page = entry.pages.get(cursor)!;
      // Keep the daemon's admission order, including active turns also present
      // in the head. Device UUID timestamps are not an ordering authority.
      const older = new Set(page.runs.map(run => run.requestId));
      const latest = new Map(runs.map(run => [run.requestId, run]));
      runs = [...page.runs.map(run => {
        const head = latest.get(run.requestId);
        return head && (Number(head.frames.at(-1)?.seq) || 0) >= (Number(run.frames.at(-1)?.seq) || 0) ? head : run;
      }), ...runs.filter(run => !older.has(run.requestId))];
      cursor = page.nextBefore;
    }
    return { ...entry.head, runs, nextBefore: cursor };
  }

  private publish(key: string, entry: Entry) {
    if (this.entries.get(key) !== entry || !entry.active()) return false;
    if (entry.apply(this.snapshot(entry)) === false) { this.entries.delete(key); return false; }
    return true;
  }

  private async backfill(key: string, entry: Entry) {
    while (this.entries.get(key) === entry && entry.active()) {
      const before = this.snapshot(entry).nextBefore;
      if (!before) return;
      const active = entry.active;
      const page = await entry.fetch({ ...entry.command, open: undefined, before });
      if (this.entries.get(key) !== entry || !active() || !entry.active()) return;
      if (page.checkout?.revision !== entry.head.checkout?.revision) {
        this.entries.delete(key);
        return;
      }
      if (page.nextBefore === before) throw new Error('Conversation history did not advance.');
      this.cache(entry, { ...page, runs: page.runs ?? [] }, before);
      if (!this.publish(key, entry)) return;
    }
  }
}
