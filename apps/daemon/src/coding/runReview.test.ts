import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { decodeSession } from '@lucidity/runtime';
import type { RunReview } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import { inspectRun, continuationRequest } from './runReview.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-review-')), repo = join(dir, 'repo'), db = join(dir, 'runtime.sqlite');
  mkdirSync(repo);
  git(repo, 'init', '-qb', 'feature');
  git(repo, 'config', 'user.name', 'test'); git(repo, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(repo, 'file'), 'original\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'initial');
  let store = new RuntimeStore(db);
  const request = { id: uuidv7(), kind: 'code' as const, repoId: 'repo', senderKind: 'human' as const, mode: 'in-place' as const, prompt: 'Edit and publish', stream: true };
  store.accept(request);
  store.set('provider-runs', request.id, { version: 1, provider: 'codex', accountId: 'work', requestId: request.id, ownerPid: 0, cwd: repo, sessionId: 'native', turnId: 'turn' });
  const command = { action: 'inspect-run' as const, repoId: 'repo', checkout: true, requestId: request.id };
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, repo, db, request, command, get store() { return store; }, reopen() { store.close(); store = new RuntimeStore(db); } };
}

for (const effect of ['file', 'external']) test(`SIGKILL after a ${effect} effect preserves uncertainty and read-only evidence`, async (t) => {
  const f = fixture(t);
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { RuntimeStore } from ${JSON.stringify(new URL('../runtimeStore.ts', import.meta.url).href)};
    import { writeFileSync } from 'node:fs';
    const store = new RuntimeStore(${JSON.stringify(f.db)});
    store.append(${JSON.stringify(f.request.id)}, { type: 'delta', text: 'Starting action' });
    store.append(${JSON.stringify(f.request.id)}, { type: 'tool_call', name: 'Bash', phase: 'start', itemId: 'native-tool' });
    store.append(${JSON.stringify(f.request.id)}, { type: 'approval_request', id: 'expired', toolName: 'Bash' });
    writeFileSync(${JSON.stringify(effect === 'file' ? join(f.repo, 'file') : join(f.dir, 'external-receipt'))}, ${JSON.stringify('action happened\n')});
    process.kill(process.pid, 'SIGKILL');
  `], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  // Reopen explicitly after the child so the WAL is tested, including committed events.
  f.reopen();
  f.store.reconcile(() => false);
  writeFileSync(join(f.repo, 'manual'), 'later manual edit');
  const before = git(f.repo, 'status', '--porcelain');
  const head = git(f.repo, 'rev-parse', 'HEAD');
  const terminal = f.store.read(f.request.id);
  const review = await inspectRun(f.store, f.command);
  assert.equal(review.progress, 'Starting action');
  assert.match(review.changes, /manual/);
  assert.match(review.unresolved.join('\n'), /no completion receipt/);
  assert.match(review.unresolved.join('\n'), /approval expired/);
  assert.match(review.unresolved.join('\n'), /external action/);
  assert.equal(git(f.repo, 'status', '--porcelain'), before);
  assert.equal(git(f.repo, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(f.store.read(f.request.id), terminal);
  if (effect === 'external') {
    assert.equal(review.diff, '');
    assert.equal(readFileSync(join(f.dir, 'external-receipt'), 'utf8'), 'action happened\n');
  } else assert.match(review.diff, /action happened/);
  f.reopen();
  assert.deepEqual(f.store.get('run-reviews', f.request.id), JSON.parse(JSON.stringify(review)));
});

test('review and one continuation survive restart and duplicate submission atomically', async (t) => {
  const f = fixture(t);
  f.store.reconcile(() => false);
  const terminal = f.store.read(f.request.id);
  f.store.set('reconciliation', f.request.id, { status: 'completed', result: { text: 'Saved provider answer' } });
  const review = await inspectRun(f.store, f.command);
  assert.equal(review.answer, 'Saved provider answer');
  const command = { ...f.command, action: 'continue-run' as const, reviewId: review.reviewId, instruction: 'Check the publication receipt, then describe the remaining work.' };
  const request = continuationRequest(f.store, command);
  assert.notEqual(request.id, f.request.id);
  assert.equal(request.recoveryOf, f.request.id);
  assert.equal(decodeSession(request.resume!).accountId, 'work');
  assert.equal(request.afterRequestId, undefined);
  assert.equal(request.images, undefined);
  const badQueue: any = {}; badQueue.cycle = badQueue;
  assert.throws(() => f.store.accept(request, badQueue));
  assert.equal(f.store.get<RunReview>('run-reviews', f.request.id)?.continuedAt, undefined);
  assert.equal(f.store.status(request.id).exists, false);
  const accepted = f.store.accept(request, { request, state: 'queued' });
  assert.equal(accepted.duplicate, false);
  f.reopen();
  assert.equal(f.store.accept(continuationRequest(f.store, command)).duplicate, true);
  const restored = await inspectRun(f.store, f.command);
  assert.equal(restored.reviewId, review.reviewId);
  assert.equal(restored.instruction, command.instruction);
  assert.ok(restored.continuedAt);
  assert.deepEqual(f.store.read(f.request.id), terminal);
  assert.equal(f.store.commands(conversationKey(request)).length, 2);
  assert.throws(() => continuationRequest(f.store, { ...command, instruction: 'Do something else' }), /already accepted/);
});

test('continuation rejects stale reviews, wrong workspaces and wholesale replay', async (t) => {
  const f = fixture(t);
  f.store.reconcile(() => false);
  const first = await inspectRun(f.store, f.command);
  const current = await inspectRun(f.store, f.command);
  const command = { ...f.command, action: 'continue-run' as const, reviewId: current.reviewId, instruction: 'Check the result first' };
  assert.throws(() => continuationRequest(f.store, { ...command, reviewId: first.reviewId }), /Refresh/);
  assert.throws(() => continuationRequest(f.store, { ...command, repoId: 'other' }), /selected workspace/);
  for (const instruction of ['', f.request.prompt, '/approve'])
    assert.throws(() => continuationRequest(f.store, { ...command, instruction }), /new continuation/);
  const request = continuationRequest(f.store, command);
  assert.throws(() => f.store.accept({ ...request, workerId: uuidv7() }), /current review/);
  rmSync(f.repo, { recursive: true });
  assert.throws(() => continuationRequest(f.store, command), /unavailable/);
});


test('a new user message may repeat the text without replaying the old execution', async t => {
  const f = fixture(t);
  f.store.reconcile(() => false);
  const review = await inspectRun(f.store, f.command);
  const request = { ...f.request, id: review.continuationId, recoveryOf: f.request.id, recoveryReviewId: review.reviewId, queue: true };
  assert.throws(() => f.store.accept({ ...request, prompt: '/approve' }), /current review/);
  assert.throws(() => f.store.accept({ ...request, repoId: 'other' }), /current review/);
  assert.equal(f.store.accept(request).duplicate, false);
  assert.equal(f.store.accept(request).duplicate, true);
  assert.equal(f.store.commands(conversationKey(request)).length, 2);
  assert.equal(f.store.read(f.request.id).frames.at(-1)?.code, 'interrupted_unknown');
});
