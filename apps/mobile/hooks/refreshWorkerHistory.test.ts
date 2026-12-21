import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HistoryPages, type WorkspaceCommand, type WorkspaceSnapshot } from '@lucidity/shared';
import { HistoryReads } from '../lib/historyReads';
import { workerHistory } from '../lib/workerHistory';
import { historyGapRow } from '../lib/historyGap';
import { transcriptMessages } from '../lib/chat-transcript';
import type { AskMessage } from './useLucidAsk';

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
  const lane = { ...worker, computerId: 'computer', messages: [] as AskMessage[] };
  const stateRef = { current: { workers: { worker: lane } } };
  const reads: (string | undefined)[] = [];
  const request = (index: number) => `01900000-${index.toString(16).padStart(4, '0')}-7000-8000-000000000001`;
  const runs = Array.from({ length: 1025 }, (_, index) => ({
    requestId: request(index), prompt: `Turn ${index}`, terminated: true,
    frames: [{ seq: 1, type: 'done', text: `Reply ${index}` }],
  }));
  let failOlder = true;
  let headEnd = 1000;
  let account = 'owner';
  let hold: (() => void) | undefined;
  const client = { availability: () => ({ canSend: true }),
    workspaces: async ({ before }: WorkspaceCommand) => {
      reads.push(before);
      if (before && failOlder) { failOlder = false; throw new Error('Disconnected'); }
      const end = before === undefined ? headEnd : runs.findIndex(run => run.requestId === before);
      const snapshot = { workers: [worker], runs: runs.slice(end - 10, end), nextBefore: request(end - 10) };
      if (before === request(980)) await new Promise<void>(resolve => { hold = resolve; });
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
  assert.deepEqual(reads, [undefined, request(990), request(990)]);
  const loaded = stateRef.current.workers.worker.messages;
  assert.equal(loaded.length, 40);

  const stale = historyPages.loadOlder(key);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(hold);
  account = 'other';
  hold();
  await stale;
  assert.equal(stateRef.current.workers.worker.messages, loaded);

  // Reopen with materialized messages from the phone and no raw page cache.
  account = 'owner';
  historyPages.clear();
  headEnd = 1025;
  const local: AskMessage = { id: 'local-failure', role: 'lucid', state: 'error', requestId: request(1019), text: 'Local only' };
  stateRef.current.workers.worker.messages = [...loaded, local];
  await load('worker');
  const gap = () => historyGapRow(transcriptMessages(stateRef.current.workers.worker.messages), historyPages.boundary(key));
  assert.equal(gap(), `${request(1015)}:user`);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads.slice(-2), [request(980), undefined]);

  await historyPages.loadOlder(key);
  assert.equal(gap(), `${request(1005)}:user`);
  assert.deepEqual(reads.slice(-2), [undefined, request(1015)]);
  assert.ok(stateRef.current.workers.worker.messages.some(message => message.id === local.id));
});
