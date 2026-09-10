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

test('run phase: dispatches workers, integrates cleanly, reports a full fleet_done', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const tasks: any[] = [];
    const api = {
      async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
        const body = options.body ? JSON.parse(String(options.body)) : undefined;
        if (endpoint === '/api/tasks' && options.method === 'POST') {
          tasks.push(body);
          return { id: body?.id ?? 'parent-1' } as T;
        }
        return {} as T;
      },
    };
    const events: any[] = [];
    const prCalls: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'ship it', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        api,
        baseDir,
        maxParallel: 2,
        runWorker: fakeWorker((id) => ({ file: `${id}.txt`, content: `work ${id}\n` })),
        openPr: async (wt, branch, summary, base) => {
          prCalls.push({ wt, branch, summary, base });
          return { url: `https://github.com/x/y/pull/${prCalls.length}` };
        },
      },
    );

    // Dogfood: a parent goal + two subtasks (worker = subtask, id = workerId).
    assert.equal(tasks.length, 3);
    assert.equal(tasks[0].title, 'ship it');
    assert.ok(tasks.slice(1).every((t) => IDS.includes(t.id)));

    // Each worker went working → review, then merged at integration.
    for (const id of IDS) {
      const statuses = events.filter((e) => e.type === 'worker_status' && e.workerId === id).map((e) => e.status);
      assert.ok(statuses.includes('working'), `${id} working`);
      assert.ok(statuses.includes('review'), `${id} review`);
      assert.ok(statuses.includes('merged'), `${id} merged`);
    }
    const done = events.find((e) => e.type === 'fleet_done');
    assert.deepEqual({ delivered: done.delivered, total: done.total }, { delivered: 2, total: 2 });
    assert.ok(!events.some((e) => e.type === 'fleet_conflict'));

    // Per-feature delivery: one PR PER worker, each from its OWN fleet/ branch, titled from the
    // worker, targeting the fork-point base — not one combined PR.
    assert.equal(prCalls.length, 2, 'one PR opened per worker');
    assert.ok(prCalls.every((c) => c.branch.startsWith('fleet/osm/')), 'each PR from its own worker branch');
    assert.equal(new Set(prCalls.map((c) => c.branch)).size, 2, 'two distinct worker branches');
    // Titled from the worker's OWN commit subject, prefix stripped — not from the lane title
    // ('w1'/'w2'), which is just the first line of the brief and names the request (#308).
    assert.deepEqual(
      prCalls.map((c) => c.summary.title).sort(),
      IDS.map((id) => `added ${id}.txt`).sort(),
      "each PR titled from its worker's commits",
    );
    assert.ok(prCalls.every((c) => typeof c.base === 'string' && c.base.length > 0), 'PRs target the fork-point branch');
    // Each worker's PR URL arrives as its own worker_pr event.
    const prEvents = events.filter((e) => e.type === 'worker_pr');
    assert.equal(prEvents.length, 2, 'a worker_pr per worker');
    assert.ok(prEvents.every((e) => typeof e.url === 'string'), 'each worker_pr carries a url');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase: ephemeral skips the dogfood task graph', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const tasks: any[] = [];
    const api = {
      async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
        if (endpoint === '/api/tasks' && options.method === 'POST') {
          tasks.push(JSON.parse(String(options.body)));
          return { id: 'x' } as T;
        }
        return {} as T;
      },
    };
    const events: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'quick', plan: plan(), ephemeral: true },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        api,
        baseDir,
        maxParallel: 2,
        runWorker: fakeWorker((id) => ({ file: `${id}.txt`, content: `x ${id}\n` })),
        openPr: async () => ({ url: 'https://github.com/x/y/pull/1' }),
      },
    );
    assert.equal(tasks.length, 0, 'no board tasks created for an ephemeral run');
    const done = events.find((e) => e.type === 'fleet_done');
    assert.equal(done.delivered, 2, 'but the workers still deliver their PRs');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase: overlapping workers each get their own PR (no local merge, no conflict)', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const events: any[] = [];
    const prBranches: string[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'ship it', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        maxParallel: 2,
        // Both rewrite the SAME file — under the old combined-merge model the second conflicted.
        // Per-feature delivery never merges them locally, so both still ship as independent PRs;
        // any overlap is the user's to resolve when they merge the PRs on GitHub.
        runWorker: fakeWorker((id) => ({ file: 'README.md', content: `# hi\nfrom ${id}\n` })),
        openPr: async (_wt, branch) => {
          prBranches.push(branch);
          return { url: `https://github.com/x/y/pull/${prBranches.length}` };
        },
      },
    );
    assert.ok(!events.some((e) => e.type === 'fleet_conflict'), 'per-feature delivery never conflicts locally');
    assert.equal(events.filter((e) => e.type === 'worker_pr' && e.url).length, 2, 'both workers delivered a PR');
    assert.equal(new Set(prBranches).size, 2, 'two distinct worker branches, no shared merge target');
    const done = events.find((e) => e.type === 'fleet_done');
    assert.deepEqual({ delivered: done.delivered, total: done.total }, { delivered: 2, total: 2 });
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase: a failed worker is not delivered and never gets a PR', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const events: any[] = [];
    const prCalls: any[] = [];
    // IDS[1] errors mid-run; IDS[0] succeeds.
    const runWorker = async (req: any, deps: RunConductTurnDeps) => {
      if (req.workerId === IDS[1]) {
        deps.send({ type: 'error', requestId: req.id, message: 'boom' });
        return;
      }
      const entry = deps.repos.find((r) => r.id === req.repoId)!;
      const ws = await ensureWorkspace(entry.path, req.repoId, {
        fresh: true,
        baseDir: deps.baseDir,
        workerId: req.workerId,
      });
      writeFileSync(join(ws.path, `${req.workerId}.txt`), 'ok\n');
      git(ws.path, ['add', '-A']);
      git(ws.path, ['commit', '-qm', 'work']);
      deps.send({ type: 'code_result', requestId: req.id, branch: ws.branch, diff: 'diff --git a/x b/x\n+x' });
      deps.send({ type: 'done', requestId: req.id });
    };
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'ship it', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        maxParallel: 2,
        runWorker,
        openPr: async (_wt, branch) => {
          prCalls.push(branch);
          return { url: 'https://github.com/x/y/pull/1' };
        },
      },
    );
    // The failed worker is 'failed', never delivered — and no PR is opened for it.
    const failedStatuses = events.filter((e) => e.type === 'worker_status' && e.workerId === IDS[1]).map((e) => e.status);
    assert.ok(failedStatuses.includes('failed'));
    assert.ok(!failedStatuses.includes('merged'), 'a failed worker is never reported delivered');
    assert.equal(prCalls.length, 1, 'only the healthy worker got a PR');
    assert.ok(!events.some((e) => e.type === 'worker_pr' && e.workerId === IDS[1]), 'no worker_pr for the failed worker');
    // Only the healthy worker delivered.
    const done = events.find((e) => e.type === 'fleet_done');
    assert.deepEqual({ delivered: done.delivered, total: done.total }, { delivered: 1, total: 2 });
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase: nothing to deliver opens no PR', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const events: any[] = [];
    let prCalled = false;
    // Every worker errors mid-run → nothing to deliver, so no PR is opened.
    const runWorker = async (req: any, deps: RunConductTurnDeps) => {
      deps.send({ type: 'error', requestId: req.id, message: 'boom' });
    };
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'ship it', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        maxParallel: 2,
        runWorker,
        openPr: async () => {
          prCalled = true;
          return {};
        },
      },
    );
    const done = events.find((e) => e.type === 'fleet_done');
    assert.equal(done.delivered, 0);
    assert.equal(prCalled, false, 'no PR opened when nothing was delivered');
    assert.ok(!events.some((e) => e.type === 'worker_pr'), 'no worker_pr events');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase: a cancelled run skips integration entirely', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const ac = new AbortController();
    ac.abort(); // cancelled before it starts
    const events: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'run', prompt: 'ship it', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        signal: ac.signal,
        runWorker: fakeWorker((id) => ({ file: `${id}.txt`, content: `x\n` })),
      },
    );
    assert.ok(!events.some((e) => e.type === 'fleet_done'), 'no integration on a cancelled run');
    assert.ok(!events.some((e) => e.type === 'worker_status' && e.status === 'merged'), 'nothing merged');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('setup phase: creates the task graph + announces queued workers, runs no code', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const tasks: any[] = [];
    const api = {
      async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
        const body = options.body ? JSON.parse(String(options.body)) : undefined;
        if (endpoint === '/api/tasks' && options.method === 'POST') {
          tasks.push(body);
          return { id: body?.id ?? 'parent-1' } as T;
        }
        return {} as T;
      },
    };
    const events: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'setup', prompt: 'x', plan: plan() },
      { repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), send: (o) => events.push(o), api, baseDir },
    );
    assert.equal(tasks.length, 3, 'parent + two subtasks created');
    for (const id of IDS) {
      assert.ok(events.some((e) => e.type === 'worker_status' && e.workerId === id && e.status === 'queued'));
    }
    assert.ok(!events.some((e) => e.type === 'code_result'), 'setup writes no code');
    assert.ok(!events.some((e) => e.type === 'fleet_done'), 'setup does not integrate');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('integrate phase: opens a PR per committed worker on demand', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    // Simulate what the design-first chat leaves behind: each worker's branch with a commit.
    for (const [i, id] of IDS.entries()) {
      const ws = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: id });
      writeFileSync(join(ws.path, `${i}.txt`), 'x\n');
      git(ws.path, ['add', '-A']);
      git(ws.path, ['commit', '-qm', 'chat work']);
    }
    const events: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795934', repoId: 'osm', phase: 'integrate', prompt: 'x', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        openPr: async (_wt, branch) => ({ url: `https://github.com/x/y/pull/${branch}` }),
      },
    );
    const done = events.find((e) => e.type === 'fleet_done');
    assert.deepEqual({ delivered: done.delivered, total: done.total }, { delivered: 2, total: 2 });
    assert.equal(events.filter((e) => e.type === 'worker_pr' && e.url).length, 2, 'a PR per worker');
    assert.ok(IDS.every((id) => events.some((e) => e.type === 'worker_status' && e.workerId === id && e.status === 'merged')));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('run phase without a plan errors cleanly', async () => {
  const repo = initRepo();
  try {
    const events: any[] = [];
    await runConductTurn(
      { id: IDS[0]!, repoId: 'osm', phase: 'run', prompt: 'ship it' },
      { repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), send: (o) => events.push(o) },
    );
    assert.ok(events.some((e) => e.type === 'error' && /needs an approved plan/.test(e.message)));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('an unknown repo errors', async () => {
  const events: any[] = [];
  await runConductTurn(
    { id: IDS[0]!, repoId: 'nope', phase: 'plan', prompt: 'x' },
    { repos: [], executor: fakeExecutor(''), send: (o) => events.push(o) },
  );
  assert.ok(events.some((e) => e.type === 'error' && /allowlist/.test(e.message)));
});

// A worker that stops to ASK you something never commits: its branch still sits on base. Delivery
// used to run anyway, open an empty PR that fails, and file it under DELIVERED wearing that error
// — while it was really waiting for an answer. It belongs in review, with its worktree intact so
// a steer can continue in it.
test('integrate phase: a worker that never committed is left waiting, not delivered', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    // Worker 0 did the work; worker 1 only asked a question, so its worktree stays untouched.
    const ws0 = await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: IDS[0]! });
    writeFileSync(join(ws0.path, 'done.txt'), 'x\n');
    git(ws0.path, ['add', '-A']);
    git(ws0.path, ['commit', '-qm', 'real work']);
    await ensureWorkspace(repo, 'osm', { fresh: true, baseDir, workerId: IDS[1]! });

    const events: any[] = [];
    await runConductTurn(
      { id: '019f861a-abfe-71ed-bd9c-aec5eb795935', repoId: 'osm', phase: 'integrate', prompt: 'x', plan: plan() },
      {
        repos: [{ id: 'osm', path: repo }],
        executor: fakeExecutor(''),
        send: (o) => events.push(o),
        baseDir,
        openPr: async (_wt, branch) => ({ url: `https://github.com/x/y/pull/${branch}` }),
      },
    );

    const prs = events.filter((e) => e.type === 'worker_pr');
    assert.deepEqual(prs.map((e) => e.workerId), [IDS[0]], 'only the worker with commits gets a PR');
    const statusOf = (id: string) =>
      events.filter((e) => e.type === 'worker_status' && e.workerId === id).at(-1)?.status;
    assert.equal(statusOf(IDS[0]!), 'merged');
    assert.equal(statusOf(IDS[1]!), 'review', 'the asking worker stays in review, not delivered');
    const done = events.find((e) => e.type === 'fleet_done');
    assert.deepEqual({ delivered: done.delivered, total: done.total }, { delivered: 1, total: 2 });
    assert.ok(existsSync(sessionWorktreePath('osm', baseDir, IDS[1]!)), 'its worktree survives for a steer');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('an individually interrupted worker is never delivered as a completed PR', async () => {
  const repo = initRepo();
  const baseDir = tmpBase();
  try {
    const events: any[] = [];
    let opened = false;
    await runConductTurn(
      { id: IDS[0]!, repoId: 'osm', phase: 'run', prompt: 'test', plan: plan(), ephemeral: true },
      {
        repos: [{ id: 'osm', path: repo }], executor: fakeExecutor(''), baseDir,
        send: (event) => events.push(event),
        runWorker: async (req, deps) => { deps.send({ type: 'cancelled', requestId: req.id }); },
        openPr: async () => { opened = true; return { url: 'unexpected' }; },
      },
    );
    assert.equal(opened, false);
    assert.equal(events.filter((event) => event.type === 'worker_status' && event.detail === 'Stopped').length, 2);
    assert.equal(events.find((event) => event.type === 'fleet_done').delivered, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(baseDir, { recursive: true, force: true }); }
});
