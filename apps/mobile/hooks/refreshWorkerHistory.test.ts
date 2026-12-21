import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HistoryPages, type WorkspaceCommand, type WorkspaceSnapshot } from '@lucidity/shared';
import { HistoryReads } from '../lib/historyReads';
import { workerHistory } from '../lib/workerHistory';

// Exercise the production worker callback with synthetic transport and state.
const source = ts.createSourceFile('useWorktrees.ts', readFileSync(new URL('./useWorktrees.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
let callback = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'loadWorker')
    callback = (node.initializer as ts.CallExpression).arguments[0]!.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(callback);
const compiled = ts.transpileModule(`(${callback})`, { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;

test('cold worker reads one page, keeps the transcript on failure, and retries the same cursor', async () => {
  const historyPages = new HistoryPages();
  const historyKey = (...parts: string[]) => JSON.stringify(parts);
  const key = historyKey('owner', 'computer', 'repo', 'worker');
  const worker = { workerId: 'worker', repoId: 'repo', state: 'ready' };
  const lane = { ...worker, computerId: 'computer', messages: [] };
  const stateRef = { current: { workers: { worker: lane } } };
  const reads: (string | undefined)[] = [];
  const runs = Array.from({ length: 1000 }, (_, index) => ({
    requestId: String(index), prompt: `Turn ${index}`, terminated: true,
    frames: [{ seq: 1, type: 'done', text: `Reply ${index}` }],
  }));
  let failOlder = true;
  let account = 'owner';
  let hold: (() => void) | undefined;
  const client = { availability: () => ({ canSend: true }),
    workspaces: async ({ before }: WorkspaceCommand) => {
      reads.push(before);
      if (before && failOlder) { failOlder = false; throw new Error('Disconnected'); }
      const end = before === undefined ? runs.length : Number(before);
      const snapshot = { workers: [worker], runs: runs.slice(end - 10, end), nextBefore: String(end - 10) };
      if (before === '980') await new Promise<void>(resolve => { hold = resolve; });
      return snapshot;
    } };
  const load = runInNewContext(compiled, {
    getSharedRoomClient: () => client, accountId: 'owner',
    useComputerStore: { getState: () => ({ account, presence: { computer: { id: 'computer' } } }) },
    historyPages, stateRef, historyKey, historyReads: { current: new HistoryReads() },
    workspaceRevisions: { current: new Map() },
    workspaceLane: (worker: WorkspaceSnapshot['workers'][number]) => worker,
    workerHistory,
    setState: (update: (previous: typeof stateRef.current) => typeof stateRef.current) => { stateRef.current = update(stateRef.current); },
    patchWorker: () => {},
  }) as (id: string) => Promise<void>;
  await Promise.all([load('worker'), load('worker')]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, [undefined]);
  const latest = stateRef.current.workers.worker.messages;
  assert.equal(latest.length, 20);
  await historyPages.loadOlder(key);
  assert.equal(historyPages.status(key), 'error');
  assert.equal(stateRef.current.workers.worker.messages, latest);
  await Promise.all([historyPages.loadOlder(key), historyPages.loadOlder(key)]);
  assert.deepEqual(reads, [undefined, '990', '990']);
  const loaded = stateRef.current.workers.worker.messages;
  assert.equal(loaded.length, 40);

  const stale = historyPages.loadOlder(key);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(hold);
  account = 'other';
  hold();
  await stale;
  assert.equal(stateRef.current.workers.worker.messages, loaded);
});
