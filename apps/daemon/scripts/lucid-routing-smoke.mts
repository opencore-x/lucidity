// Opt-in subscription-provider check against a disposable local database and repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { setTestEnv, resetDatabase, as, ALICE } from '../../api/src/test/harness.ts';
import { CodexExecutor, type AgentExecutor } from '../../../packages/runtime/src/index.ts';
import { RuntimeStore } from '../src/runtimeStore.ts';
import { LaneQueue } from '../src/queue.ts';
import { LucidInvocationWorker } from '../src/lucidInvocations.ts';
import { LucidRepositoryWorker } from '../src/coding/lucidRouting.ts';
import { WorkspaceRegistry } from '../src/coding/workspaceRegistry.ts';

async function main() {
  assert.equal(process.env.TEST_DATABASE_URL, process.env.LUCID_SMOKE_DATABASE_URL,
    'Set both database variables to the same disposable database URL.');
  const target = new URL(process.env.TEST_DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname));
  assert.equal(target.pathname, '/luci259', 'Only the disposable luci259 database may be reset.');
  assert.equal(process.env.LUCID_SMOKE_PROVIDER, 'codex', 'Opt in with LUCID_SMOKE_PROVIDER=codex.');
  setTestEnv();
  const { db } = await import('../../api/src/lib/db.ts');
  const { computers } = await import('../../../packages/db/src/index.ts');
  const { createApp } = await import('../../api/src/app.ts');
  const alice = as(createApp().app, ALICE);
  await resetDatabase(db);
  const computerId = uuidv7();
  await db.insert(computers).values({ id: computerId, userId: ALICE.id, name: 'Synthetic smoke computer' });

  const dir = mkdtempSync(join(tmpdir(), 'lucid-routing-smoke-'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const remote = join(dir, 'remote'), repo = join(dir, 'calculator');
  mkdirSync(remote);
  git(remote, 'init', '-q', '-b', 'main');
  git(remote, 'config', 'user.email', 'smoke@example.invalid');
  git(remote, 'config', 'user.name', 'Smoke test');
  writeFileSync(join(remote, 'README.md'), '# Synthetic calculator\n\nThis repository implements integer addition in calculator.mjs. Run node calculator.test.mjs to check it.\n');
  writeFileSync(join(remote, 'AGENTS.md'), 'This is a disposable synthetic calculator repository. Work only inside this repository. Do not consult other directories, memories, services, or accounts. No network, publishing, or dependency installation is needed. For this smoke check, leave edits uncommitted.\n');
  writeFileSync(join(remote, '.gitignore'), 'setup-marker\n');
  writeFileSync(join(remote, 'calculator.mjs'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(join(remote, 'calculator.test.mjs'), "import assert from 'node:assert/strict';\nimport { add } from './calculator.mjs';\nassert.equal(add(2, 3), 5);\nassert.equal(add(-4, 2), -2);\nassert.equal(add(0, 0), 0);\n");
  git(remote, 'add', 'README.md', 'AGENTS.md', '.gitignore', 'calculator.mjs', 'calculator.test.mjs');
  git(remote, 'commit', '-qm', 'Synthetic calculator fixture');
  git(dir, 'clone', remote, repo);
  const baseline = git(repo, 'rev-parse', 'HEAD');
  const repos = [{ id: 'synthetic-calculator', path: repo }];
  const store = new RuntimeStore(join(dir, 'runtime.sqlite'));
  const workspaces = new WorkspaceRegistry(store, () => repos, join(dir, 'worktrees'));
  store.set('repo-settings', repos[0].id, { copy: [], setup: 'echo ready > setup-marker' });
  const provider = new CodexExecutor();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 240_000);
  let verificationCalls = 0, codeCalls = 0, codePath = '';
  const stages: string[] = [];
  const executor: AgentExecutor = {
    name: provider.name,
    run: async (input) => {
      verificationCalls++;
      assert.equal(input.permissionMode, 'plan');
      assert.deepEqual(input.readTools, ['Read', 'Glob', 'Grep']);
      assert.equal(existsSync(join(input.cwd!, 'setup-marker')), false);
      console.log(JSON.stringify({ stage: 'verification-started' }));
      const answer = await provider.run(input);
      assert.equal(git(input.cwd!, 'status', '--porcelain'), '');
      console.log(JSON.stringify({ stage: 'verification-finished', verdict: JSON.parse(answer.text).verdict }));
      return answer;
    },
    async *runStream(input) {
      codeCalls++;
      codePath = input.cwd!;
      assert.equal(existsSync(join(codePath, 'setup-marker')), true);
      console.log(JSON.stringify({ stage: 'code-started' }));
      yield* provider.runStream(input);
    },
  };
  const coding = new LucidRepositoryWorker({
    store, workspaces, repos: () => repos, computerId, executor, queue: new LaneQueue(), signal: controller.signal,
    request: async (_account, id, action, body) => {
      const response = await alice('POST', `/api/repository-routing/${id}/${action}`, body);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      if (action === 'progress') stages.push((body as { state: string }).state);
      return response.body;
    },
  });
  const options = {
    account: () => ({ apiUrl: 'http://isolated.test', apiKey: ALICE.key }),
    store, signal: controller.signal, executor, coding,
    api: () => ({
      pending: async () => {
        const response = await alice('GET', '/api/lucid/invocations?pending=1');
        assert.equal(response.status, 200);
        return response.body;
      },
      act: async (id: string, body: { action: string; claimToken: string; content?: string }) => {
        const response = await alice('POST', `/api/lucid/invocations/${id}`, body);
        assert.equal(response.status, 200, JSON.stringify(response.body));
        return response.body;
      },
    }),
  };
  const worker = new LucidInvocationWorker(options);
  const started = Date.now();
  try {
    const task = await alice('POST', '/api/tasks', { title: 'Fix synthetic calculator addition' });
    assert.equal(task.status, 201);
    const path = `/api/tasks/${task.body.id}/comments`;
    const sent = await alice('POST', path, {
      id: uuidv7(), invokeLucid: true,
      content: '@lucid fix add in synthetic-calculator so it adds both inputs. Run node calculator.test.mjs and leave the fix uncommitted. Do not change the test or publish anything.',
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    await worker.tick();
    await worker.drain();
    const final = await alice('GET', `/api/repository-routing/${sent.body.lucidInvocation.id}`);
    assert.equal(final.status, 200);
    const run = final.body.routing.runs.at(-1);
    const frames = run ? store.read(run.runId).frames : [];
    assert.equal(final.body.invocation.status, 'completed', JSON.stringify({ routing: final.body.routing, finalFrames: frames.slice(-3) }));
    assert.deepEqual(stages, ['verifying', 'working', 'completed']);
    assert.equal(final.body.routing.runs.length, 1);
    assert.equal(workspaces.list().length, 1);
    assert.equal(frames.at(-1)?.type, 'done');
    execFileSync(process.execPath, [join(codePath, 'calculator.test.mjs')], { cwd: codePath });
    assert.equal(readFileSync(join(codePath, 'calculator.test.mjs'), 'utf8'), readFileSync(join(remote, 'calculator.test.mjs'), 'utf8'));
    assert.equal(git(codePath, 'status', '--porcelain'), 'M calculator.mjs');
    assert.equal(git(repo, 'status', '--porcelain'), '');
    assert.equal(git(repo, 'rev-parse', 'HEAD'), baseline);
    const thread = await alice('GET', path);
    assert.equal(thread.body.filter((row: { id: string }) => row.id !== sent.body.id).length, 0, 'Private Code output must stay out of the source thread.');
    await worker.tick();
    await new LucidInvocationWorker(options).tick();
    await worker.drain();
    assert.equal(verificationCalls, 1);
    assert.equal(codeCalls, 1);
    assert.equal(workspaces.list().length, 1);
    console.log(JSON.stringify({ provider: 'codex', status: 'passed', stages, verificationCalls, codeCalls, worktrees: 1, privateHistory: true, duplicateReplay: false, ms: Date.now() - started }));
  } finally {
    clearTimeout(timeout);
    controller.abort();
    await worker.drain();
    await provider.dispose();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
