import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor } from '@lucidity/runtime';
import { ensureWorkspace, sessionWorktreePath } from './worktree.js';
import { runConductTurn, diffStat, type RunConductTurnDeps } from './conduct.js';
import type { FleetPlan } from '@lucidity/shared';

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}
function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'a@b.c']);
  git(dir, ['config', 'user.name', 'test']);
  writeFileSync(join(dir, 'README.md'), '# hi\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'init']);
  return dir;
}
function tmpBase(): string {
  return mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
}

const IDS = [
  '019f861a-7dd6-74b0-9a46-15271385fc0f',
  '019f861a-91af-7fa8-97bd-a23dafd6513f',
];

/** An executor whose planning turn emits a fenced-JSON plan then completes. */
function fakeExecutor(planText: string): AgentExecutor {
  return {
    runStream: async function* () {
      yield { type: 'delta', text: planText } as never;
      yield { type: 'done', text: planText, sessionId: 'sess-1' } as never;
    },
  } as unknown as AgentExecutor;
}

/** A worker that does what runCodeTurn does to git — creates its worktree, writes+commits —
 *  then emits a code_result + done. `fileFor` decides what it writes (drives the conflict test). */
function fakeWorker(fileFor: (workerId: string) => { file: string; content: string }) {
  return async (req: { id: string; repoId: string; workerId?: string }, deps: RunConductTurnDeps) => {
    const entry = deps.repos.find((r) => r.id === req.repoId)!;
    const ws = await ensureWorkspace(entry.path, req.repoId, {
      fresh: true,
      baseDir: deps.baseDir,
      workerId: req.workerId,
    });
    const { file, content } = fileFor(req.workerId!);
    writeFileSync(join(ws.path, file), content);
    git(ws.path, ['add', '-A']);
    // Shaped like a real worker commit: `codeCommitMessage` prefixes Lucid's own summary of what
    // it did, and the PR title is now read back off exactly this (#308).
    git(ws.path, ['commit', '-qm', `Lucid: added ${file}`]);
    deps.send({
      type: 'code_result',
      requestId: req.id,
      branch: ws.branch,
      diff: `diff --git a/${file} b/${file}\n+++ b/${file}\n+${content.trim()}`,
    });
    deps.send({ type: 'done', requestId: req.id });
  };
}

function plan(): FleetPlan {
  return {
    goal: 'ship it',
    workers: [
      { workerId: IDS[0]!, title: 'w1', brief: 'do one', ownedPaths: ['a'], mergeOrder: 1 },
      { workerId: IDS[1]!, title: 'w2', brief: 'do two', ownedPaths: ['b'], mergeOrder: 2 },
    ],
  };
}

test('diffStat counts additions, removals, files', () => {
  const d = 'diff --git a/x b/x\n+++ b/x\n--- a/x\n+added one\n+added two\n-removed';
  assert.deepEqual(diffStat(d), { added: 2, removed: 1, files: 1 });
});

test('plan phase: emits a fleet_plan parsed from the lead, and creates nothing', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const planText =
      'Splitting into two.\n```json\n' +
      JSON.stringify({
        workers: [
          { title: 'api', brief: 'the api', ownedPaths: ['apps/api'], mergeOrder: 1 },
          { title: 'mobile', brief: 'the app', ownedPaths: ['apps/mobile'], mergeOrder: 2 },
        ],
      }) +
      '\n```';
    const events: any[] = [];
    await runConductTurn(
      { id: IDS[0]!, repoId: 'osm', phase: 'plan', prompt: 'ship the thing' },
      { repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(planText), send: (o) => events.push(o), baseDir },
    );
    const fleetPlan = events.find((e) => e.type === 'fleet_plan');
    assert.ok(fleetPlan, 'a fleet_plan was emitted');
    assert.equal(fleetPlan.plan.goal, 'ship the thing');
    assert.equal(fleetPlan.plan.workers.length, 2);
    assert.ok(events.some((e) => e.type === 'done'));
    assert.ok(!events.some((e) => e.type === 'worker_status'), 'plan runs no workers');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('completed workers keep committed and uncommitted files without publication', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const events: any[] = [];
    await runConductTurn(
      { id: 'run-1', repoId: 'osm', phase: 'run', prompt: 'work', plan: plan(), ephemeral: true },
      {
        repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), baseDir,
        send: (o) => events.push(o),
        runWorker: async (req, deps) => {
          await fakeWorker((id) => ({ file: `${id}.txt`, content: 'committed\n' }))(req, deps);
          writeFileSync(join(sessionWorktreePath('osm', baseDir, req.workerId), 'draft.txt'), 'keep me');
        },
      },
    );
    for (const id of IDS) {
      const path = sessionWorktreePath('osm', baseDir, id);
      assert.ok(existsSync(join(path, `${id}.txt`)));
      assert.ok(existsSync(join(path, 'draft.txt')));
      assert.equal(git(path, ['rev-list', '--count', 'HEAD']).trim(), '2');
      assert.equal(events.filter((e) => e.type === 'worker_status' && e.workerId === id).at(-1).status, 'review');
    }
    assert.equal(events.some((e) => e.type === 'worker_pr'), false);
    assert.equal(events.some((e) => e.status === 'merged'), false);
    assert.equal(events.find((e) => e.type === 'fleet_done').delivered, 0);
    assert.equal(events.at(-1).type, 'done');
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});

test('an old deliver command cannot publish or delete existing work', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ws = await ensureWorkspace(repo, 'osm', { baseDir, workerId: IDS[0] });
    writeFileSync(join(ws.path, 'draft.txt'), 'keep');
    const events: any[] = [];
    await runConductTurn(
      { id: 'deliver-1', repoId: 'osm', phase: 'integrate', prompt: '', plan: plan() },
      { repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), baseDir, send: (o) => events.push(o) },
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'error');
    assert.match(events[0].message, /worker chat/);
    assert.ok(existsSync(join(ws.path, 'draft.txt')));
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});

test('failed and interrupted workers stay failed without reporting delivery', async () => {
  const repo = initRepo();
  try {
    const events: any[] = [];
    await runConductTurn(
      { id: 'run-2', repoId: 'osm', phase: 'run', prompt: 'work', plan: plan(), ephemeral: true },
      {
        repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), send: (o) => events.push(o),
        runWorker: async (req, deps) => deps.send({ type: req.workerId === IDS[0] ? 'error' : 'cancelled', requestId: req.id }),
      },
    );
    assert.equal(events.filter((e) => e.type === 'worker_status' && e.status === 'failed').length, 2);
    assert.equal(events.some((e) => e.status === 'merged' || e.type === 'worker_pr'), false);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a cancelled parent starts no workers', async () => {
  const repo = initRepo();
  try {
    const controller = new AbortController();
    controller.abort();
    let starts = 0;
    await runConductTurn(
      { id: 'run-3', repoId: 'osm', phase: 'run', prompt: 'work', plan: plan(), ephemeral: true },
      { repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), send: () => {}, signal: controller.signal,
        runWorker: async () => { starts++; } },
    );
    assert.equal(starts, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
