import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HistoryReads } from '../lib/historyReads';
import { HistoryPages } from '@lucidity/shared';
import { checkoutMessages } from '../lib/checkoutHistory';
import { readCheckoutHead } from '../lib/checkoutMigration';

// Run the production callback with synthetic persistence and transport. This
// catches wiring mistakes that pure migration/pagination tests cannot exercise.
const source = ts.createSourceFile('useLucidAsk.tsx', readFileSync(new URL('./useLucidAsk.tsx', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callback = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'refreshMainHistory')
    callback = (node.initializer as ts.CallExpression).arguments[0]!.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(callback);
const compiled = ts.transpileModule(`(${callback})`, { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;

function fixture() {
  let computer = 'mac', writable = false, saved: any;
  const commands: any[] = [];
  let snapshot: any = { workers: [], runs: [], checkout: { repoId: 'repo', revision: '0' } };
  const client = { availability: (_feature: string, _provider?: string, readOnly?: boolean) => ({ canSend: readOnly || writable }),
    workspaces: async (command: any) => {
      commands.push(command);
      if (command.action === 'import') snapshot = { ...snapshot, legacyMessages: command.legacy.messages,
        checkout: { ...snapshot.checkout, resume: command.legacy.resume } };
      return snapshot;
    } };
  const refs: any = {
    clientRef: { current: client }, mainLoads: { current: new HistoryReads() }, mainPages: new HistoryPages(),
    mainReadTokens: { current: new Map() },
    mainClearing: { current: new Set() }, mainVersions: { current: new Map() }, checkoutContextsRef: { current: {} },
    sessionsRef: { current: { repo: [{ id: 'legacy', role: 'lucid', text: 'Old answer' }] } },
    sessionIdsRef: { current: { repo: 'original-session' } },
  };
  const refresh = runInNewContext(compiled, { ...refs, accountId: 'owner', readCheckoutHead, checkoutMessages,
    historyKey: (...parts: string[]) => JSON.stringify(parts),
    useComputerStore: { getState: () => ({ account: 'owner', presence: { computer: { id: computer } } }) }, pendingSwitch: () => false,
    setCheckoutContexts: () => {}, setSessionIds: () => {}, setSessions: (update: any) => { refs.sessionsRef.current = update(refs.sessionsRef.current); },
    persistRef: { current: async (checkoutContexts: any) => { saved = JSON.parse(JSON.stringify({ checkoutContexts })); } },
    loadSessions: async () => saved,
  }) as (repoId: string) => Promise<void>;
  return { refresh, refs, client, commands,
    older: () => refs.mainPages.loadOlder(JSON.stringify(['owner', 'mac', 'repo'])), setWritable: () => { writable = true; }, changeComputer: () => { computer = 'other'; },
    setSnapshot: (value: any) => { snapshot = value; } };
}

test('Main observer refresh retains the original resume for a later controller import', async () => {
  const f = fixture();
  await f.refresh('repo');
  assert.equal(f.refs.sessionIdsRef.current.repo, undefined);
  assert.equal(f.refs.checkoutContextsRef.current.repo.legacyImport.resume, 'original-session');
  f.setWritable();
  await f.refresh('repo');
  assert.equal(f.commands.find(command => command.action === 'import')?.legacy.resume, 'original-session');
  assert.equal(f.refs.sessionIdsRef.current.repo, 'original-session');
  assert.equal(f.refs.checkoutContextsRef.current.repo.legacyImport, undefined);
});

test('Main checks the computer again after history returns, before any import', async () => {
  const f = fixture(); f.setWritable();
  const fetch = f.client.workspaces;
  f.client.workspaces = async command => { const result = await fetch(command); f.changeComputer(); return result; };
  await f.refresh('repo');
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].action, 'history');
  assert.equal(f.refs.checkoutContextsRef.current.repo, undefined);
  assert.equal(f.refs.sessionIdsRef.current.repo, 'original-session');
});

test('a late observer page cannot erase the persisted intent of a pending import', async () => {
  const f = fixture();
  const page = { workers: [], runs: [], checkout: { repoId: 'repo', revision: '0' }, nextBefore: 'older' };
  f.setSnapshot(page);
  const fetch = f.client.workspaces;
  let finishArchive!: (value: any) => void, failImport: ((error: Error) => void) | undefined;
  let imports = 0;
  f.client.workspaces = command => {
    if (command.before) return new Promise(resolve => { finishArchive = resolve; });
    if (command.action === 'import') { imports++; return new Promise((_resolve, reject) => { failImport = reject; }); }
    return fetch(command);
  };
  await f.refresh('repo');
  const loading = f.older();
  await new Promise(resolve => setImmediate(resolve));
  f.setWritable();
  const migrating = f.refresh('repo');
  for (let i = 0; !failImport && i < 50; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(failImport);
  finishArchive({ ...page, nextBefore: undefined });
  await loading;
  assert.equal(f.refs.checkoutContextsRef.current.repo.legacyImport.attempted, true);
  failImport(new Error('Acknowledgement lost'));
  await assert.rejects(migrating, /Acknowledgement lost/);
  await f.refresh('repo');
  assert.equal(imports, 1);
  assert.equal(f.refs.checkoutContextsRef.current.repo.legacyImport.resume, 'original-session');
});

test('cold Main opens a 1,000-turn transcript with one head read, even during concurrent preparation', async () => {
  const f = fixture();
  f.refs.sessionsRef.current = {};
  f.refs.sessionIdsRef.current = {};
  const runs = Array.from({ length: 1000 }, (_, index) => ({
    requestId: String(index), prompt: `Turn ${index}`, terminated: true,
    frames: [{ seq: 1, type: 'done', text: `Reply ${index}` }],
  }));
  f.client.workspaces = async command => {
    f.commands.push(command);
    const end = command.before === undefined ? runs.length : Number(command.before);
    return { workers: [], checkout: { repoId: 'repo', revision: '0' },
      runs: runs.slice(end - 10, end), nextBefore: String(end - 10) };
  };
  await Promise.all([f.refresh('repo'), f.refresh('repo')]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.commands.length, 1);
  assert.equal(f.refs.sessionsRef.current.repo.length, 20);
  await Promise.all([f.older(), f.older(), f.older()]);
  assert.deepEqual(f.commands.map(command => command.before), [undefined, '990']);
  assert.equal(f.refs.sessionsRef.current.repo.length, 40);
  assert.equal(f.refs.sessionsRef.current.repo[0].text, 'Turn 980');
});
