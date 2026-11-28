import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { ATTACHMENT_READ_CHUNK_BYTES, type ChatAttachment } from '@lucidity/shared';
import { ChatAttachmentCache } from './chatAttachments.js';

async function fixture(
  t: { after(fn: () => Promise<void>): void },
  size = ATTACHMENT_READ_CHUNK_BYTES + 3
) {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-attachments-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.alloc(size, 97);
  const attachment: ChatAttachment = {
    id: randomUUID(),
    name: 'data.bin',
    mediaType: 'application/octet-stream',
    size,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    origin: 'generated',
  };
  return { directory, bytes, attachment, requestId: uuidv7() };
}

test('downloads in bounded slices, joins concurrent opens, verifies bytes and serves cached files offline', async (t) => {
  const f = await fixture(t);
  let calls = 0,
    identity: string | undefined = 'account/computer';
  const cache = new ChatAttachmentCache(
    f.directory,
    () => identity,
    async (workspace, command) => {
      calls++;
      assert.equal(workspace, 'workspace');
      assert.equal(command.requestId, f.requestId);
      assert.ok(command.length <= ATTACHMENT_READ_CHUNK_BYTES);
      return {
        attachment: f.attachment,
        offset: command.offset,
        base64: f.bytes
          .subarray(command.offset, command.offset + command.length)
          .toString('base64'),
        eof: command.offset + command.length === f.bytes.length,
      };
    }
  );
  const [first, second] = await Promise.all([
    cache.prepare('workspace', f.requestId, f.attachment),
    cache.prepare('workspace', f.requestId, f.attachment),
  ]);
  assert.equal(calls, 2);
  assert.equal(first.path, second.path);
  assert.deepEqual(await readFile(first.path), f.bytes);
  assert.ok(!first.url.includes(f.directory));
  assert.equal(cache.asset(first.url)?.path, first.path);
  await cache.prepare('workspace', f.requestId, f.attachment);
  assert.equal(calls, 2, 'cached opens do not need the computer online');
  identity = 'other-account/computer';
  assert.equal(cache.asset(first.url), undefined);
  identity = undefined;
  await assert.rejects(cache.prepare('workspace', f.requestId, f.attachment), /Sign in/);
});

test('rejects corrupt bytes and account switches without granting an asset', async (t) => {
  const f = await fixture(t, 3);
  let identity = 'owner',
    mode = 'corrupt';
  const cache = new ChatAttachmentCache(
    f.directory,
    () => identity,
    async () => {
      if (mode === 'switch') identity = 'other';
      return {
        attachment: f.attachment,
        offset: 0,
        base64: Buffer.from('bad').toString('base64'),
        eof: true,
      };
    }
  );
  await assert.rejects(cache.prepare('work', f.requestId, f.attachment), /verification/);
  mode = 'switch';
  await assert.rejects(
    cache.prepare('work', f.requestId, f.attachment),
    /account or computer changed/
  );
});

test('a tombstone revokes cached URLs and prevents a concurrent download restoring the file', async (t) => {
  const f = await fixture(t, 3);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });
  const cache = new ChatAttachmentCache(
    f.directory,
    () => 'owner',
    async () => {
      started();
      await gate;
      return { attachment: f.attachment, offset: 0, base64: f.bytes.toString('base64'), eof: true };
    }
  );
  const loading = cache.prepare('work', f.requestId, f.attachment);
  await reading;
  await assert.rejects(
    cache.prepare('work', f.requestId, { ...f.attachment, deleted: true }),
    /deleted/
  );
  release();
  await assert.rejects(loading, /deleted/);
  await assert.rejects(cache.prepare('work', f.requestId, f.attachment), /deleted/);
});

test('cache capacity evicts older copies without deleting the durable source', async (t) => {
  const f = await fixture(t, 3);
  let reads = 0;
  const copies = new Map<string, ChatAttachment>();
  const cache = new ChatAttachmentCache(f.directory, () => 'owner', async (_workspace, command) => {
    reads++;
    return { attachment: copies.get(command.attachmentId)!, offset: 0, base64: f.bytes.toString('base64'), eof: true };
  }, 3);
  const first = f.attachment, second = { ...first, id: randomUUID() };
  copies.set(first.id, first); copies.set(second.id, second);
  const old = await cache.prepare('work', f.requestId, first);
  const latest = await cache.prepare('work', f.requestId, second);
  assert.equal(cache.asset(old.url), undefined);
  assert.equal(cache.asset(latest.url)?.path, latest.path);
  await assert.rejects(readFile(old.path), { code: 'ENOENT' });
  await cache.prepare('work', f.requestId, first);
  assert.equal(reads, 3, 'the evicted original is fetched again from the computer');
});
