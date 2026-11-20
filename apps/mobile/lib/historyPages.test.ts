import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import { HistoryReads } from './historyReads';
import { HistoryPages } from './historyPages';

const tick = () => new Promise(resolve => setImmediate(resolve));
const snapshot = (ids: string[], nextBefore?: string, revision = '0'): WorkspaceSnapshot => ({
  workers: [], checkout: { repoId: 'repo', conversationId: 'main', revision, resume: ids.at(-1) },
  runs: ids.map(requestId => ({ requestId, prompt: requestId, terminated: true, frames: [] })), nextBefore,
});
const command: WorkspaceCommand = { action: 'history', checkout: true, repoId: 'repo', open: true };
const ids = (page: WorkspaceSnapshot) => page.runs?.map(run => run.requestId);

test('fresh heads bypass held archive work, retain admission order and reuse loaded cursor ranges', async () => {
  const reads = new HistoryReads(), pages = new HistoryPages();
  const calls: WorkspaceCommand[] = [], applied: WorkspaceSnapshot[] = [];
  let head = snapshot(['old-active', 'middle', 'last'], 'middle');
  let finish!: (page: WorkspaceSnapshot) => void;
  const fetch = async (input: WorkspaceCommand) => {
    calls.push(input);
    return input.before ? new Promise<WorkspaceSnapshot>(resolve => { finish = resolve; }) : head;
  };
  const refresh = () => reads.run('mac/main', async () => {
    pages.update('mac/main', await fetch(command), fetch, command, page => { applied.push(page); }, () => true);
  });
  await refresh();
  assert.equal(calls.length, 2);
  head = snapshot(['old-active', 'last', 'new'], 'last');
  await refresh();
  assert.equal(calls.filter(call => !call.before).length, 2, 'new head does not wait for archive');
  assert.equal(applied.at(-1)?.checkout?.resume, 'new');
  finish(snapshot(['first', 'old-active', 'older']));
  await tick();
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
  assert.deepEqual(before, ['new1']);
  assert.deepEqual(ids(applied.at(-1)!), ['active', 'old', 'bridge1', 'bridge2', 'bridge3', 'new1', 'new2']);
});

test('failed archive reads preserve the head and retry only the missing cursor on refresh', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  let attempts = 0;
  const fetch = async () => { if (++attempts === 1) throw new Error('offline'); return snapshot(['older']); };
  const update = () => pages.update('mac/main', snapshot(['current'], 'current'), fetch, command,
    page => { applied.push(page); }, () => true);
  update(); await tick();
  assert.deepEqual(ids(applied.at(-1)!), ['current']);
  assert.equal(attempts, 1, 'no unbounded retry loop');
  update(); await tick();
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
  pages.update('mac/main', snapshot([], undefined, 'cleared'), fetch, command, apply, () => active);
  finish(snapshot(['old'])); await tick();
  assert.deepEqual(ids(applied.at(-1)!), []);
  pages.update('mac/main', snapshot(['after'], 'after', 'cleared'), fetch, command, apply, () => active);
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
  await tick();
  finished = true;
  pages.update('mac/main', snapshot(['latest'], 'latest'), fetch, command, apply, () => true);
  await tick();
  assert.equal(reads, 2);
  assert.equal(applied.at(-1)?.runs?.find(run => run.requestId === 'active')?.terminated, true);
});

test('a newer terminal frame in backfill wins over an active turn from an earlier head read', async () => {
  const pages = new HistoryPages(), applied: WorkspaceSnapshot[] = [];
  const head = snapshot(['active', 'latest'], 'latest');
  head.runs![0] = { ...head.runs![0]!, terminated: false, frames: [{ type: 'delta', text: 'Working', seq: 1 }] };
  const archived = snapshot(['active']);
  archived.runs![0]!.frames = [{ type: 'done', text: 'Finished', seq: 2 }];
  pages.update('mac/main', head, async () => archived, command, page => { applied.push(page); }, () => true);
  await tick();
  assert.equal(applied.at(-1)?.runs?.[0]?.terminated, true);
  assert.equal(applied.at(-1)?.runs?.[0]?.frames.at(-1)?.text, 'Finished');
});
