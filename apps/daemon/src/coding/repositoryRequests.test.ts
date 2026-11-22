import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { HarnessRequestSchema, type RepositoryRequest, type CodeRequest } from '@lucidity/shared';
import { RepositoryRequestWorker } from './repositoryRequests.js';
import { TurnLogStore } from '../turnLog.js';
import { DurableTurnQueue, turnLane } from '../room/turnQueue.js';
import { LaneQueue } from '../queue.js';
type ParsedCode = Extract<ReturnType<typeof HarnessRequestSchema.parse>, { kind: 'code' }>;

test('approved requests survive queue pause, remain immutable, and execute exactly once after resume', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'repository-request-'));
  const logs = new TurnLogStore({ dir });
  const controller = new AbortController();
  const sender = { id: uuidv7(), name: 'Vikas', handle: 'vikas', avatarUrl: null };
  const recipient = { ...sender, id: uuidv7(), name: 'Ankit', handle: 'ankit' };
  const target = { workerId: uuidv7(), mode: 'worktree' as const, expectedBranch: 'feature/test', conversationRevision: '0' };
  const image = { name: 'screen.png', caption: 'Original screenshot', mediaType: 'image/png' as const, dataBase64: 'c2NyZWVu' };
  const { dataBase64, ...metadata } = image;
  let row: RepositoryRequest = { id: uuidv7(), destinationId: uuidv7(), prompt: 'A long prompt\n'.repeat(1000), digest: 'a'.repeat(64), status: 'approved', sender, recipient, repoId: 'app', projectName: 'Project', computerId: 'mac', createdAt: new Date().toISOString(), target };
  row.images = [{ ...metadata, sha256: createHash('sha256').update(Buffer.from(dataBase64, 'base64')).digest('hex') }];
  let account = { apiUrl: 'https://fixture.invalid', apiKey: 'alice' }, available = true;
  const calls: string[] = [], states: string[] = [];
  const worker = new RepositoryRequestWorker({ account: () => account, computerId: 'mac', store: logs.runtime, signal: controller.signal,
    workspaces: { agentConversations: () => available ? [{ repoId: 'app', workerId: target.workerId, mode: 'worktree', path: '/fixture', revision: '0', title: 'Worktree 1', started: true, conversationId: 'fixture', status: 'idle', lastRequestId: undefined, provider: undefined }] : [] },
    allowInPlace: () => false, branch: async () => 'feature/test', enqueue: request => queue.enqueue(HarnessRequestSchema.parse(request) as ParsedCode),
    api: () => ({ images: async () => [image], pending: async () => ['approved', 'delivering', 'queued'].includes(row.status) ? [row] : [], act: async (_request, status) => {
      states.push(status); if (status !== 'unavailable') assert.ok(['approved', 'delivering', 'queued', 'delivered'].includes(row.status));
      row = { ...row, status: row.status === 'delivered' ? 'delivered' : status }; return row;
    } }),
  });
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw: () => {}, execute: async request => {
    await worker.validate(request as CodeRequest); calls.push(request.id); logs.append(request.id, { type: 'done', text: 'Private result' });
  } });
  t.after(() => { controller.abort(); queue.stop(); logs.runtime.close(); rmSync(dir, { recursive: true, force: true }); });
  logs.runtime.set('queue-pauses', turnLane({ id: row.id, kind: 'code', senderKind: 'agent', repoId: row.repoId, workerId: target.workerId, mode: 'worktree', prompt: 'placeholder' }), true);
  await worker.tick(); await worker.tick();
  assert.equal(row.status, 'queued'); assert.deepEqual(calls, []);
  const saved = logs.runtime.command(row.id) as CodeRequest;
  assert.deepEqual(saved.images, [{ name: image.name, mediaType: image.mediaType, dataBase64 }]);
  assert.match(saved.prompt, /Original screenshot/);
  await assert.rejects(worker.validate({ ...saved, images: undefined }), /Images no longer match/);
  await assert.rejects(worker.validate({ ...saved, images: [{ ...saved.images![0]!, dataBase64: 'ZGlmZmVyZW50' }] }), /Images no longer match/);
  assert.equal(Buffer.from(saved.files![0]!.dataBase64, 'base64').toString(), row.prompt);
  assert.throws(() => queue.draft(row.id), /cannot be edited/);
  await assert.rejects(queue.control(row.id, 'steer', uuidv7()), /separate turn/);
  await assert.rejects(worker.validate({ ...saved, prompt: 'Tampered' }), /no longer matches/);
  assert.ok(!states.includes('delivered'));
  available = false; await assert.rejects(worker.validate(saved), /unavailable/); available = true;
  account = { ...account, apiKey: 'other' };
  // The real API rejects the other account; local scope checks independently reject a different worktree.
  await assert.rejects(worker.validate({ ...saved, workerId: uuidv7() }), /another request/);
  account = { ...account, apiKey: 'alice' };
  await queue.control(row.id, 'resume');
  for (let i = 0; i < 100 && !calls.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(calls, [row.id], JSON.stringify(logs.read(row.id).frames)); assert.equal(row.status, 'delivered');
  await worker.tick(); assert.deepEqual(calls, [row.id]);
});

test('a full queue retries without blocking another request or crossing an account switch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'repository-claim-'));
  const logs = new TurnLogStore({ dir }), controller = new AbortController();
  t.after(() => { controller.abort(); logs.runtime.close(); rmSync(dir, { recursive: true, force: true }); });
  const person = { id: uuidv7(), name: 'Teammate', handle: null, avatarUrl: null };
  const target = { workerId: uuidv7(), mode: 'worktree' as const, expectedBranch: 'feature/test', conversationRevision: '0' };
  let row: RepositoryRequest = { id: uuidv7(), destinationId: uuidv7(), prompt: 'Review this project', digest: 'a'.repeat(64), status: 'approved', sender: person, recipient: { ...person, id: uuidv7() }, repoId: 'app', projectName: 'Project', computerId: 'mac', createdAt: new Date().toISOString(), target };
  let account = { apiUrl: 'https://fixture.invalid', apiKey: 'alice' }, full = true, switchDuringClaim = false, enqueued = 0;
  const otherId = uuidv7();
  const worker = new RepositoryRequestWorker({ account: () => account, computerId: 'mac', store: logs.runtime, signal: controller.signal,
    workspaces: { agentConversations: () => [{ repoId: 'app', workerId: target.workerId, mode: 'worktree', path: '/fixture', revision: '0', title: 'Worktree', started: true, conversationId: 'fixture', status: 'idle', lastRequestId: undefined, provider: undefined }] },
    allowInPlace: () => false, branch: async () => 'feature/test', enqueue: request => {
      if (full && request.id === row.id) throw Error('Queue is full');
      logs.runtime.accept(HarnessRequestSchema.parse(request)); enqueued++;
    },
    api: () => ({ pending: async () => [row, { ...row, id: otherId }], act: async (request, status) => {
      if (request.id === row.id) row = { ...row, status };
      if (switchDuringClaim) account = { ...account, apiKey: 'bob' };
      return { ...request, status };
    } }),
  });
  await worker.tick();
  assert.equal(row.status, 'delivering'); assert.equal(enqueued, 1);
  assert.equal(logs.runtime.command(row.id), undefined);
  assert.ok(logs.runtime.command(otherId));
  full = false;
  await worker.tick(); await worker.tick();
  assert.equal(row.status, 'queued'); assert.equal(enqueued, 2);
  row = { ...row, id: uuidv7(), status: 'approved' }; switchDuringClaim = true;
  await assert.rejects(worker.tick(), /account changed/);
  assert.equal(enqueued, 2);
});
