import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceCommand, WorkspaceSnapshot } from './workspaces.js';
import { HistoryPages } from './historyPages.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const snapshot = (ids: string[], nextBefore?: string, revision = '0'): WorkspaceSnapshot => ({
  workers: [], checkout: { repoId: 'repo', conversationId: 'main', revision, resume: ids.at(-1) },
  runs: ids.map(requestId => ({ requestId, prompt: requestId, terminated: true, frames: [] })), nextBefore,
});
const command: WorkspaceCommand = { action: 'history', checkout: true, repoId: 'repo', open: true };
const ids = (page: WorkspaceSnapshot) => page.runs?.map(run => run.requestId);

test('fresh heads bypass held archive work, retain admission order and reuse loaded cursor ranges', async () => {
  const pages = new HistoryPages();
  const calls: WorkspaceCommand[] = [], applied: WorkspaceSnapshot[] = [];
  let head = snapshot(['old-active', 'middle', 'last'], 'middle');
  let finish!: (page: WorkspaceSnapshot) => void;
  const fetch = async (input: WorkspaceCommand) => {
    calls.push(input);
    return input.before ? new Promise<WorkspaceSnapshot>(resolve => { finish = resolve; }) : head;
  };
  const refresh = async () => {
    pages.update('mac/main', await fetch(command), fetch, command, page => { applied.push(page); }, () => true);
  };
  await refresh();
  assert.equal(calls.length, 1);
  const archive = pages.loadOlder('mac/main');
  assert.equal(pages.loadOlder('mac/main'), archive);
  head = snapshot(['old-active', 'last', 'new'], 'last');
  await refresh();
  assert.equal(calls.filter(call => !call.before).length, 2, 'new head does not wait for archive');
  assert.equal(applied.at(-1)?.checkout?.resume, 'new');
  finish(snapshot(['first', 'old-active', 'older']));
  await archive;
  assert.deepEqual(ids(applied.at(-1)!), ['first', 'old-active', 'older', 'middle', 'last', 'new']);
  assert.equal(applied.at(-1)?.checkout?.resume, 'new', 'old archive cannot regress current metadata');
  for (let i = 0; i < 5; i++) await refresh();
  assert.equal(calls.filter(call => call.before).length, 1, 'polling reuses the archive');
  assert.equal(calls.find(call => call.before)?.open, undefined);
});

test('old active turns do not disguise a gap after more than one page of new messages', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [], before: string[] = [];
  const fetch = async (input: WorkspaceCommand) => {
    before.push(input.before!);
    return snapshot(['bridge1', 'bridge2', 'bridge3'], 'bridge1');
  };
  const apply = (page: WorkspaceSnapshot) => { applied.push(page); };
  pages.update('mac/main', snapshot(['active', 'old', 'bridge1']), fetch, command, apply, () => true);
  await tick();
  pages.update('mac/main', snapshot(['active', 'new1', 'new2'], 'new1'), fetch, command, apply, () => true);
  await tick();
  assert.deepEqual(before, [], 'a head gap is left for an explicit request');
  await pages.loadOlder('mac/main');
  assert.deepEqual(before, ['new1']);
  assert.deepEqual(ids(applied.at(-1)!), ['active', 'old', 'bridge1', 'bridge2', 'bridge3', 'new1', 'new2']);
});

test('failed archive reads preserve the head and retry only the missing cursor on demand', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  let attempts = 0;
  const fetch = async () => { if (++attempts === 1) throw new Error('offline'); return snapshot(['older']); };
  const update = () => pages.update('mac/main', snapshot(['current'], 'current'), fetch, command,
    page => { applied.push(page); }, () => true);
  update(); await pages.loadOlder('mac/main');
  assert.equal(pages.status('mac/main'), 'error');
  assert.deepEqual(ids(applied.at(-1)!), ['current']);
  assert.equal(attempts, 1, 'no unbounded retry loop');
  update(); await tick();
  assert.equal(attempts, 1);
  await pages.loadOlder('mac/main');
  assert.equal(attempts, 2);
  assert.deepEqual(ids(applied.at(-1)!), ['older', 'current']);
  update(); await tick();
  assert.equal(attempts, 2);
});

test('clears and identity changes discard late archive results', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  let finish!: (page: WorkspaceSnapshot) => void, active = true;
  const fetch = () => new Promise<WorkspaceSnapshot>(resolve => { finish = resolve; });
  const apply = (page: WorkspaceSnapshot) => { applied.push(page); };
  pages.update('mac/main', snapshot(['before'], 'before'), fetch, command, apply, () => active);
  void pages.loadOlder('mac/main'); await tick();
  pages.update('mac/main', snapshot([], undefined, 'cleared'), fetch, command, apply, () => active);
  finish(snapshot(['old'])); await tick();
  assert.deepEqual(ids(applied.at(-1)!), []);
  pages.update('mac/main', snapshot(['after'], 'after', 'cleared'), fetch, command, apply, () => active);
  void pages.loadOlder('mac/main');
  await tick();
  active = false;
  finish(snapshot(['stale'], undefined, 'cleared')); await tick();
  assert.deepEqual(ids(applied.at(-1)!), ['after']);
});

test('an old active turn leaving the head refreshes its cached archive state', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  let finished = false, reads = 0;
  const archive = () => {
    const page = snapshot(['active', 'older']);
    page.runs![0]!.terminated = finished;
    return page;
  };
  const fetch = async () => { reads++; return archive(); };
  const apply = (page: WorkspaceSnapshot) => { applied.push(page); };
  const head = snapshot(['active', 'latest'], 'latest');
  head.runs![0]!.terminated = false;
  pages.update('mac/main', head, fetch, command, apply, () => true);
  await pages.loadOlder('mac/main');
  finished = true;
  pages.update('mac/main', snapshot(['latest'], 'latest'), fetch, command, apply, () => true);
  await pages.loadOlder('mac/main');
  assert.equal(reads, 2);
  assert.equal(applied.at(-1)?.runs?.find(run => run.requestId === 'active')?.terminated, true);
});

test('a newer terminal frame wins over an active head despite reordered or duplicate frames', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  const head = snapshot(['active', 'latest'], 'latest');
  head.runs![0] = { ...head.runs![0]!, terminated: false, frames: [{ type: 'delta', text: 'Working', seq: 1 }] };
  const archived = snapshot(['active']);
  archived.runs![0]!.frames = [{ type: 'done', text: 'Finished', seq: 2 },
    { type: 'delta', seq: 1 }, { type: 'delta', seq: 1 }];
  pages.update('mac/main', head, async () => archived, command, page => { applied.push(page); }, () => true);
  await pages.loadOlder('mac/main');
  assert.equal(applied.at(-1)?.runs?.[0]?.terminated, true);
  assert.equal(applied.at(-1)?.runs?.[0]?.frames[0]?.text, 'Finished');
});

test('a 1,000-turn cold transcript reads one page at rest and advances through bounded coverage', async () => {
  const pages = new HistoryPages(2, 4);
  const key = 'account/computer/main';
  const turns = Array.from({ length: 1000 }, (_, n) => `turn-${n}`);
  const requests: (string | undefined)[] = [];
  const rendered = new Set<string>();
  const fetch = async ({ before }: WorkspaceCommand) => {
    requests.push(before);
    const end = before ? turns.indexOf(before) : turns.length;
    const start = Math.max(0, end - 10);
    return snapshot(turns.slice(start, end), end - start === 10 ? turns[start] : undefined);
  };
  const update = async () => pages.update(key, await fetch(command), fetch, command, page => {
    assert.ok(page.runs!.length <= 50, 'raw frame batches stay bounded');
    for (const run of page.runs!) rendered.add(run.requestId);
  }, () => true);
  await update();
  await tick();
  assert.deepEqual(requests, [undefined]);
  assert.equal(rendered.size, 10);
  for (let n = 1; n <= 99; n++) {
    assert.equal(pages.status(key), 'ready', `page ${n}`);
    await Promise.all([pages.loadOlder(key), pages.loadOlder(key), pages.loadOlder(key)]);
    assert.equal(requests.length, n + 1);
    assert.equal(requests.at(-1), turns[1000 - n * 10]);
    assert.equal(rendered.size, (n + 1) * 10);
    if (n % 20 === 0) {
      // A reopened/reconnected view reuses verified cursor coverage.
      pages.update(key, snapshot(turns.slice(-10), turns[990]), fetch, command, () => {}, () => true);
      // Reinstall the renderer for the next read without making a wire request.
      pages.update(key, snapshot(turns.slice(-10), turns[990]), fetch, command, page => {
        for (const run of page.runs!) rendered.add(run.requestId);
      }, () => true);
    }
  }
  await pages.loadOlder(key);
  assert.equal(requests.length, 101, 'the final empty page is requested only on demand');
  assert.equal(pages.status(key), 'end');
});

test('a switched view, evicted scope and mismatched revision cannot publish old callbacks', async () => {
  const pages = new HistoryPages(1);
  let finish!: (page: WorkspaceSnapshot) => void;
  let viewed = true;
  let last: WorkspaceSnapshot | undefined;
  const fetch = () => new Promise<WorkspaceSnapshot>(resolve => { finish = resolve; });
  const apply = (page: WorkspaceSnapshot) => { last = page; };
  const update = (key: string, id: string, rev = '0') => pages.update(key, snapshot([id], id, rev), fetch, command, apply, () => true);

  update('account-a/mac/main', 'a');
  const switched = pages.loadOlder('account-a/mac/main', () => viewed);
  await tick();
  viewed = false;
  finish(snapshot(['stale']));
  await switched;
  assert.deepEqual(ids(last!), ['a']);

  const pending = pages.loadOlder('account-a/mac/main');
  await tick();
  update('account-b/other/worker', 'b');
  finish(snapshot(['stale']));
  await pending;
  assert.deepEqual(ids(last!), ['b']);
  assert.equal(pages.status('account-a/mac/main'), 'end');

  const wrongRevision = pages.loadOlder('account-b/other/worker');
  await tick();
  finish(snapshot(['wrong-revision'], undefined, '3'));
  await wrongRevision;
  assert.deepEqual(ids(last!), ['b']);
  assert.equal(pages.status('account-b/other/worker'), 'error');
});

test('a cursor cycle leaves the last verified page readable and retryable', async () => {
  const pages = new HistoryPages();
  const key = 'account/computer/worker';
  let last: WorkspaceSnapshot | undefined;
  pages.update(key, snapshot(['latest'], 'latest'), async ({ before }) =>
    before === 'latest' ? snapshot(['older'], 'older') : snapshot(['bad'], 'latest'),
  command, page => { last = page; }, () => true);
  await pages.loadOlder(key);
  await pages.loadOlder(key);
  assert.deepEqual(ids(last!), ['older', 'latest']);
  assert.equal(pages.status(key), 'error');
});
