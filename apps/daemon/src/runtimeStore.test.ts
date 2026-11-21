import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { HarnessRequest } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from './runtimeStore.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-runtime-'));
  const store = new RuntimeStore(join(dir, 'runtime.sqlite'));
  const request: HarnessRequest = { id: uuidv7(), senderKind: 'human', kind: 'code', repoId: 'repo', workerId: uuidv7(), stream: true, prompt: 'work' };
  return { store, request, dir, close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('commands and receipts survive restart and reject conflicting idempotency keys', () => {
  const f = fixture();
  try {
    const accepted = f.store.accept(f.request);
    assert.equal(accepted.duplicate, false);
    const restarted = new RuntimeStore(join(f.dir, 'runtime.sqlite'));
    try {
      assert.deepEqual(restarted.accept(f.request), { duplicate: true, frames: accepted.frames });
      assert.throws(() => restarted.accept({ ...f.request, prompt: 'different' } as HarnessRequest), /different input/);
      assert.equal(restarted.commands(conversationKey(f.request)).length, 1);
    } finally { restarted.close(); }
  } finally { f.close(); }
});

test('queue acceptance rolls back command, queue entry and receipt together', () => {
  const f = fixture();
  try {
    const cycle: any = {};
    cycle.self = cycle;
    assert.throws(() => f.store.accept(f.request, cycle));
    assert.equal(f.store.read(f.request.id).exists, false);
    assert.equal(f.store.get('queue', f.request.id), undefined);
    const entry = { request: f.request, state: 'queued' };
    const receipt = f.store.accept(f.request, entry);
    assert.deepEqual(receipt.frames.map((e) => e.type), ['accepted', 'queue_state']);
    assert.deepEqual(f.store.get('queue', f.request.id), entry);
  } finally { f.close(); }
});

test('uploaded vision bytes are accepted atomically and survive restart without changing request identity', () => {
  const f = fixture();
  try {
    const request = { ...f.request, uploadedImages: [uuidv7()] } as HarnessRequest;
    const images = [{ name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
    assert.throws(() => f.store.accept(request));
    assert.equal(f.store.read(request.id).exists, false);
    const cycle: any = {}; cycle.self = cycle;
    assert.throws(() => f.store.accept(request, cycle, images));
    assert.equal(f.store.get('request-images', request.id), undefined);
    f.store.accept(request, { request, state: 'queued' }, images);
    const restarted = new RuntimeStore(join(f.dir, 'runtime.sqlite'));
    try {
      assert.deepEqual(restarted.images(request), images);
      assert.deepEqual(restarted.command(request.id), request);
      assert.equal(restarted.accept(request).duplicate, true);
    } finally { restarted.close(); }
  } finally { f.close(); }
});

test('a committed terminal cannot be replaced or followed by ordinary output', () => {
  const f = fixture();
  try {
    f.store.accept(f.request);
    const terminal = f.store.append(f.request.id, { type: 'done', text: 'complete' });
    assert.deepEqual(f.store.append(f.request.id, { type: 'delta', text: 'late' }), terminal);
    assert.deepEqual(f.store.append(f.request.id, { type: 'error', message: 'late error' }), terminal);
    assert.equal(f.store.read(f.request.id).frames.length, 2);
    assert.ok(f.store.get('protocol-fault', f.request.id));
  } finally { f.close(); }
});

test('uploaded document metadata rolls back with acceptance and persists across restart', () => {
  const f = fixture();
  try {
    const file = { fileId: uuidv7(), name: 'Models.ppt', mediaType: 'application/vnd.ms-powerpoint', size: 11 * 1024 * 1024, md5: 'a'.repeat(32) };
    const request = { ...f.request, uploadedFiles: [file.fileId] } as HarnessRequest;
    assert.throws(() => f.store.accept(request, undefined, undefined, [{ ...file, fileId: uuidv7() }]), /Finish uploading/);
    assert.equal(f.store.read(request.id).exists, false);
    const cycle: any = {}; cycle.self = cycle;
    assert.throws(() => f.store.accept(request, cycle, undefined, [file]));
    assert.equal(f.store.get('request-files', request.id), undefined);
    f.store.accept(request, { request, state: 'queued' }, undefined, [file]);
    const reopened = new RuntimeStore(join(f.dir, 'runtime.sqlite'));
    try {
      assert.deepEqual(reopened.fileNames(request), [file.name]);
      assert.equal(reopened.accept(request).duplicate, true);
      assert.deepEqual(reopened.command(request.id), request);
    } finally { reopened.close(); }
  } finally { f.close(); }
});

test('recovery records unknown outcomes without replaying commands or failing queued work', () => {
  const f = fixture();
  try {
    f.store.accept(f.request);
    const queued = { ...f.request, id: uuidv7() };
    f.store.accept(queued, { request: queued, state: 'queued' });
    f.store.reconcile((id) => id === queued.id);
    assert.equal(f.store.read(f.request.id).frames.at(-1)?.code, 'interrupted_unknown');
    assert.equal(f.store.read(queued.id).terminated, false);
    const state = f.store.read(f.request.id);
    f.store.reconcile((id) => id === queued.id);
    assert.deepEqual(f.store.read(f.request.id), state);
  } finally { f.close(); }
});


test('SQLITE_FULL rolls back the event and blocks further admission until restart', () => {
  const f = fixture();
  try {
    f.store.accept(f.request);
    const db = (f.store as any).db;
    const pages = db.prepare('PRAGMA page_count').get().page_count;
    db.exec(`PRAGMA max_page_count=${pages}`);
    assert.throws(() => f.store.append(f.request.id, { type: 'delta', text: 'x'.repeat(128_000) }), /full/);
    assert.equal(f.store.read(f.request.id).maxSeq, 1);
    assert.equal(f.store.read(f.request.id).terminated, false);
    assert.equal(f.store.writable, false);
    assert.throws(() => f.store.accept({ ...f.request, id: uuidv7() }), /unavailable until restart/);
  } finally { f.close(); }
});


test('history pagination follows daemon admission order even when phone clocks disagree', () => {
  const f = fixture();
  try {
    const newerId = f.request.id, olderId = '00000000-0000-7000-8000-000000000001';
    f.store.accept(f.request);
    f.store.append(newerId, { type: 'done', sessionId: 'first-native', text: 'first' });
    f.store.accept({ ...f.request, id: olderId });
    f.store.append(olderId, { type: 'session', sessionId: 'second-native' });
    const key = conversationKey(f.request);
    const latest = f.store.commands(key, { limit: 1 });
    assert.equal(latest[0]?.request.id, olderId);
    assert.equal(f.store.commands(key, { limit: 1, before: olderId })[0]?.request.id, newerId);
    assert.equal(f.store.latestSession(key), 'second-native');
    assert.equal(f.store.unfinished(key), true);
  } finally { f.close(); }
});

test('execution timestamps are saved once and survive replay and restart', t => {
  const f = fixture();
  t.after(f.close);
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  f.store.accept(f.request);
  now = 10_000;
  const started = f.store.append(f.request.id, { type: 'queue_state', state: 'running', at: 99 });
  now = 40_000;
  const ended = f.store.append(f.request.id, { type: 'done', text: 'Done' });
  assert.equal(started.at, 10_000);
  assert.equal(ended.at, 40_000);
  now = 90_000;
  const reopened = new RuntimeStore(join(f.dir, 'runtime.sqlite'));
  try {
    assert.deepEqual(reopened.read(f.request.id).frames.slice(-2), [started, ended]);
    assert.deepEqual(reopened.append(f.request.id, { type: 'done' }), ended);
  } finally { reopened.close(); }
});
