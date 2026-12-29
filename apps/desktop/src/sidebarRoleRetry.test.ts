import test from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { RoomRequestTimeoutError } from '@lucidity/shared/room-client';
import type { WorkspaceCommand } from '@lucidity/shared';
import { RemoteWorkbench, type WorkbenchConnection } from './workbench.js';

const repoId = 'repo';
const now = new Date().toISOString();

/** A computer that keeps daemon-like roles. `lose` drops a reply; `hold` keeps one waiting. */
function computer() {
  const workers: { workerId: string; repoId: string; title: string; state: 'ready'; historyEmpty?: true; setup?: 'running' | 'failed'; error?: string }[] = [];
  const roles = new Map<string, { mode: string; parentWorkerId?: string }>([[repoId, { mode: 'orchestrator' }]]);
  const commands: WorkspaceCommand[] = [];
  const lost: WorkspaceCommand[] = [];
  let mainRevision = '0';
  let next: 'answer' | 'lose' | 'hold' = 'answer';
  let historyEmpty: true | undefined;
  let setup: 'running' | 'failed' | undefined;
  let held: { timeout: () => void; command: WorkspaceCommand } | undefined;
  const add = (workerId: string, role: { mode: string; parentWorkerId?: string }) => {
    if (!workers.some(worker => worker.workerId === workerId)) workers.push({ workerId, repoId, title: `Worktree ${workers.length + 1}`, state: 'ready' });
    roles.set(`${repoId}:${workerId}`, role);
  };
  const land = (command: WorkspaceCommand) => {
    const role = command.orchestrationParent ? { mode: 'worker', parentWorkerId: command.orchestrationParent.workerId } : { mode: 'orchestrator' };
    const saved = roles.get(`${repoId}:${command.workerId}`);
    if (saved && JSON.stringify(saved) !== JSON.stringify(role)) throw new Error('This worktree already has a different role.');
    add(command.workerId!, role);
    const row = workers.find(worker => worker.workerId === command.workerId)!;
    row.historyEmpty = historyEmpty;
    row.setup = setup;
    if (setup === 'failed') row.error = 'Fixture setup failed';
  };
  const list = () => ({ workers: workers.map(worker => ({ ...worker, brief: '', workspaceId: worker.workerId,
    conversationId: JSON.stringify(['code', repoId, worker.workerId]), branch: 'b', createdAt: now, updatedAt: now })),
  scope: { repoIds: [repoId], revision: commands.length }, openedCheckouts: [repoId],
  checkoutRevisions: mainRevision === '0' ? [] : [{ repoId, revision: mainRevision }],
  orchestration: [{ repoId, workerId: undefined as string | undefined }, ...workers.map(worker => ({ repoId, workerId: worker.workerId as string | undefined }))]
    .map(scope => ({ ...scope, ...(roles.get(scope.workerId ? `${repoId}:${scope.workerId}` : repoId) ?? { mode: 'direct' }) })) });
  const view: WorkbenchConnection['view'] = { auth: 'signed-in', account: { id: 'account', name: 'Fixture', email: 'fixture@example.test' },
    connected: true, presence: { daemonConnected: true, readOnly: false, computer: { id: 'computer-1', name: 'Mac mini' },
      runtime: { protocol: 1, features: ['workspaces', 'worktree-roles'], permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
        providers: { claude: { installed: true, auth: 'ok' }, codex: { installed: true, auth: 'ok' } } } } } as never;
  const client = { watchTurn() {}, unwatchTurn() {}, async request(request: { kind: string; command?: WorkspaceCommand; provider?: string }) {
    if (request.kind === 'repos') return { kind: 'repos', repos: [{ id: repoId, branch: 'dev', allowInPlace: true }] };
    if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
    if (request.kind === 'models') return { kind: 'models', provider: request.provider, models: [] };
    if (request.kind !== 'workspaces') throw new Error(`Unexpected request: ${request.kind}`);
    const command = request.command!; commands.push(command);
    if (command.action === 'history') return { kind: 'workspaces', snapshot: { workers: [], checkout: { revision: mainRevision }, runs: [] } };
    if (command.action === 'model-settings') return { kind: 'workspaces', snapshot: { workers: [], modelPreferences: null } };
    if (command.action === 'overview') return { kind: 'workspaces', snapshot: { workers: [], overviewState: { status: 'ready' } } };
    if (command.action === 'create-role') {
      const mode = next; next = 'answer';
      if (mode === 'lose') { lost.push(command); throw new RoomRequestTimeoutError(request as never); }
      if (mode === 'hold') return new Promise((_, reject) => { held = { timeout: () => reject(new RoomRequestTimeoutError(request as never)), command }; });
      land(command);
    }
    return { kind: 'workspaces', snapshot: list() };
  } };
  let listener: Parameters<WorkbenchConnection['subscribe']>[0] | undefined;
  const connection: WorkbenchConnection = { view, client: client as never, subscribe: next => {
    listener = next;
    return () => { listener = undefined; };
  } };
  return { connection, workers, commands, lost, add, land, view,
    push: () => listener?.({ type: 'frame', frame: { kind: 'workspace-update', computerId: view.presence!.computer!.id, snapshot: list() } }),
    set next(mode: typeof next) { next = mode; }, get held() { return held; },
    set historyEmpty(value: true | undefined) { historyEmpty = value; },
    set setup(value: typeof setup) { setup = value; },
    set mainRevision(revision: string) { mainRevision = revision; } };
}

async function until(check: () => boolean, label: string) {
  for (let n = 0; n < 400; n++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail(`Timed out waiting for ${label}`);
}

async function setup() {
  const c = computer();
  const a = uuidv7(), b = uuidv7();
  c.add(a, { mode: 'orchestrator' }); c.add(b, { mode: 'orchestrator' });
  const workbench = new RemoteWorkbench(c.connection, () => {}, () => true, { retryMs: 1 });
  workbench.reconcile();
  const row = (workerId?: string) => workbench.snapshot.workspaces.find(item => item.repoId === repoId && item.workerId === workerId);
  await until(() => !!row(a) && !!row(b) && !!row(undefined), 'rows');
  const createRole = (workerId: string | undefined, role: 'worker' | 'orchestrator' = 'worker') =>
    workbench.call('newTask', { workspaceId: row(workerId)!.id, role });
  const sent = () => c.commands.filter(command => command.action === 'create-role');
  return { c, a, b, workbench, row, createRole, sent };
}

test('a new empty worktree opens with its composer available while history is pending or fails', async () => {
  const { c, workbench, createRole, sent, row } = await setup();
  let failHistory: (reason?: unknown) => void = () => {};
  try {
    c.historyEmpty = true;
    const client = c.connection.client!;
    const request = client.request.bind(client);
    client.request = async (input, signal) => {
      if (input.kind === 'workspaces' && input.command.action === 'history' &&
          input.command.workerId && input.command.workerId === sent().at(-1)?.workerId)
        return new Promise((_, reject) => { failHistory = reject; });
      return request(input, signal);
    };

    await createRole(undefined, 'orchestrator');
    const id = sent().at(-1)!.workerId!;
    assert.equal(workbench.snapshot.activeId, row(id)?.id);
    assert.equal(row(id)?.historyLoading, false);
    assert.equal(row(id)?.canSend, true);
    failHistory(new Error('Fixture history unavailable'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(row(id)?.canSend, true);

    c.setup = 'running';
    await createRole(undefined, 'orchestrator');
    const preparing = row(sent().at(-1)!.workerId!);
    assert.equal(workbench.snapshot.activeId, preparing?.id);
    assert.equal(preparing?.historyLoading, false);
    assert.equal(preparing?.preparing, true);
    assert.equal(preparing?.canSend, false);
    failHistory(new Error('Fixture history unavailable'));

    c.setup = 'failed';
    await createRole(undefined, 'orchestrator');
    const failed = row(sent().at(-1)!.workerId!);
    assert.equal(failed?.preparationError, 'Fixture setup failed');
    assert.equal(failed?.canSend, false);
  } finally { failHistory(new Error('Fixture ended')); workbench.close(); }
});

for (const confirmation of ['push', 'scoped read'] as const) {
  test(`a ${confirmation} confirms the new role while its create reply is still pending`, { timeout: 10_000 }, async () => {
    const { c, createRole, sent, row, workbench } = await setup();
    try {
      c.next = 'hold';
      c.historyEmpty = true;
      const pending = createRole(undefined, 'orchestrator');
      await until(() => !!c.held, 'held creation');
      const before = c.commands.length;
      c.land(c.held!.command);
      if (confirmation === 'push') c.push();

      await pending;
      const created = row(c.held!.command.workerId);
      assert.ok(created);
      assert.equal(workbench.snapshot.activeId, created.id);
      assert.equal(created.orchestrationMode, 'orchestrator');
      assert.equal(created.canSend, true);
      assert.equal(sent().length, 1);
      assert.equal(c.commands.slice(before).some(command => command.action === 'list' && command.repoId === repoId),
        confirmation === 'scoped read');
    } finally {
      c.held?.timeout();
      workbench.close();
    }
  });
}

test('an uncertain sidebar creation keeps its ID per parent until it is confirmed', async () => {
  const { c, a, b, createRole, sent, workbench } = await setup();
  try {
    c.next = 'lose';
    await assert.rejects(createRole(a), /wasn’t created/);
    c.next = 'lose';
    await assert.rejects(createRole(b), /wasn’t created/);
    const [firstA, firstB] = c.lost;
    c.land(firstA!);
    await createRole(a);
    assert.equal(sent().at(-1)!.workerId, firstA!.workerId, 'retrying A after B still repeats A');
    await createRole(b);
    assert.equal(sent().at(-1)!.workerId, firstB!.workerId, 'B keeps its own ID');
    assert.equal(c.workers.filter(worker => worker.workerId === firstA!.workerId).length, 1, 'A landed once');
    await createRole(a);
    assert.notEqual(sent().at(-1)!.workerId, firstA!.workerId, 'a confirmed creation frees the next click');
    c.next = 'lose';
    await assert.rejects(createRole(undefined, 'orchestrator'), /wasn’t created/);
    const orchestrator = c.lost.at(-1)!;
    c.next = 'lose';
    await assert.rejects(createRole(undefined), /wasn’t created/);
    const mainWorker = c.lost.at(-1)!;
    assert.notEqual(mainWorker.workerId, orchestrator.workerId, 'a Worker never reuses an Orchestrator creation');
    await createRole(undefined, 'orchestrator');
    assert.equal(sent().at(-1)!.workerId, orchestrator.workerId);
  } finally { workbench.close?.(); }
});

test('an uncertain Main Worker is not repeated against a cleared Main conversation', async () => {
  const { c, createRole, sent, workbench, row } = await setup();
  try {
    c.next = 'lose';
    await assert.rejects(createRole(undefined), /wasn’t created/);
    const before = c.lost.at(-1)!;
    c.mainRevision = 'cleared';
    await workbench.call('activate', { workspaceId: row(undefined)!.id });
    await until(() => sent().length === 1 && c.commands.some(command => command.action === 'history'), 'Main history');
    await createRole(undefined);
    const after = sent().at(-1)!;
    assert.equal(after.orchestrationParent?.revision, 'cleared');
    assert.notEqual(after.workerId, before.workerId);
  } finally { workbench.close?.(); }
});

test('an uncertain creation is forgotten when the account or computer changes', async () => {
  const { c, a, createRole, sent, workbench, row } = await setup();
  try {
    c.next = 'lose';
    await assert.rejects(createRole(a), /wasn’t created/);
    const lost = c.lost.at(-1)!;
    c.next = 'hold';
    const pending = createRole(a);
    await until(() => !!c.held, 'held creation');
    assert.equal(c.held!.command.workerId, lost.workerId);

    (c.view.presence as { computer: { id: string } }).computer.id = 'computer-2';
    workbench.reconcile();
    await until(() => !!row(a), 'rows on the new computer');
    const listsBefore = c.commands.filter(command => command.action === 'list').length;
    c.held!.timeout();
    await assert.rejects(pending);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(c.commands.filter(command => command.action === 'list').length, listsBefore, 'a stale timeout reads nothing from the new computer');

    await createRole(a);
    assert.notEqual(sent().at(-1)!.workerId, lost.workerId, 'no ID crosses to another computer');
  } finally { workbench.close?.(); }
});
