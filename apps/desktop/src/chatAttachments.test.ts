import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { ATTACHMENT_READ_CHUNK_BYTES, type ChatAttachment } from '@lucidity/shared';
import { ChatAttachmentCache } from './chatAttachments.js';
import { ChatImageConnectionError } from './chatImageDownload.js';
import { AttachmentQuickLook } from './attachmentFiles.js';
import { LocalAttachments } from './localAttachments.js';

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

test('Quick Look uses authorized cached bytes before a source lookup, proof mint, or transfer', async t => {
  const f = await fixture(t, 3);
  const attachment = { ...f.attachment, name: 'Output.txt', mediaType: 'text/plain' };
  let reads = 0, sourceLookups = 0, mints = 0, transfers = 0, opened: string | undefined, allowed = true;
  const authorize = () => {
    if (!allowed) throw Error('Conversation access changed.');
  };
  await writeFile(join(f.directory, 'editor-endpoint.json'), JSON.stringify({ version: 1, port: 1234, computerId: 'mac' }));
  await writeFile(join(f.directory, 'chat-token'), 'a'.repeat(48));
  const local = new LocalAttachments({
    directory: f.directory, identity: () => 'owner/mac',
    mint: async () => { mints++; return { token: 'b'.repeat(64), expiresAt: new Date(Date.now() + 120_000).toISOString() }; },
    fetch: async () => { transfers++; return Response.json({}); },
  });
  const cache = new ChatAttachmentCache(f.directory, () => 'owner/mac', async () => {
    reads++;
    return { attachment, offset: 0, base64: f.bytes.toString('base64'), eof: true };
  });
  const cached = await cache.prepare('work', f.requestId, attachment, authorize);
  const panel = new AttachmentQuickLook(join(f.directory, 'preview'));
  const preview = (requestId = f.requestId) => panel.show(attachment,
    () => cache.previewPath('work', requestId, attachment, authorize, async () => {
      sourceLookups++;
      return (await local.source('mac', { requestId, attachmentId: attachment.id }))?.path;
    }),
    authorize, path => { opened = path; }, () => { opened = undefined; });
  assert.equal(await preview(), true);
  assert.deepEqual(await readFile(opened!), f.bytes);
  assert.deepEqual({ reads, sourceLookups, mints, transfers }, { reads: 1, sourceLookups: 0, mints: 0, transfers: 0 });
  await writeFile(cached.path, Buffer.alloc(f.bytes.length));
  await assert.rejects(preview(), /could not be verified/);
  assert.equal(opened, undefined);
  allowed = false;
  await assert.rejects(preview(), /Conversation access changed/);
  assert.deepEqual({ reads, sourceLookups, mints, transfers }, { reads: 1, sourceLookups: 0, mints: 0, transfers: 0 });
  allowed = true;
  assert.equal(await preview(uuidv7()), true);
  assert.deepEqual({ reads, sourceLookups, mints, transfers }, { reads: 2, sourceLookups: 1, mints: 1, transfers: 1 });
});

test('a retired conversation grant stays invalid when the bytes are reopened in a new session', async t => {
  const f = await fixture(t, 3);
  let epoch = 0, reads = 0;
  const grant = (expected: number) => () => {
    if (epoch !== expected) throw new Error('Conversation access changed.');
  };
  const cache = new ChatAttachmentCache(f.directory, () => 'same-account-and-computer', async () => {
    reads++;
    return { attachment: f.attachment, offset: 0, base64: f.bytes.toString('base64'), eof: true };
  });
  const first = await cache.prepare('workspace', f.requestId, f.attachment, grant(0));
  assert.ok(cache.asset(first.url));
  epoch++;
  assert.equal(cache.asset(first.url), undefined);
  const reopened = await cache.prepare('workspace', f.requestId, f.attachment, grant(1));
  assert.notEqual(reopened.url, first.url);
  assert.equal(cache.asset(first.url), undefined);
  assert.ok(cache.asset(reopened.url));
  assert.equal(reads, 1, 'fresh authorization can reuse the verified bytes');
});

test('resumes interrupted images from the last completed chunk using smaller reads and verifies the full image', async t => {
  const f = await fixture(t, 700 * 1024);
  const image = { ...f.attachment, mediaType: 'image/png', name: 'Screenshot.png' };
  const slices: { offset: number; length: number }[] = [];
  let badLink = true;
  const cache = new ChatAttachmentCache(f.directory, () => 'owner/computer', async (_workspace, command) => {
    const { offset, length } = command;
    slices.push({ offset, length });
    if (offset && badLink) throw new ChatImageConnectionError();
    return { attachment: image, offset, base64: f.bytes.subarray(offset, offset + length).toString('base64'), eof: offset + length === image.size };
  });
  await assert.rejects(cache.prepare('one', f.requestId, image), ChatImageConnectionError);
  const completed = slices[1]!.offset;
  assert.ok(completed > 0);
  badLink = false;
  const resumed = await cache.prepare('one', f.requestId, image);
  assert.equal(slices[2]!.offset, completed);
  assert.ok(slices[2]!.length < slices[0]!.length);
  assert.deepEqual(await readFile(resumed.path), f.bytes);
  const other = await cache.prepare('two', uuidv7(), image);
  assert.notEqual(other.path, resumed.path);
  await assert.rejects(cache.prepare('one', f.requestId, { ...image, deleted: true }), /deleted/);
  assert.equal(cache.asset(resumed.url), undefined);
  assert.equal(cache.asset(other.url)?.path, other.path);
});

test('corrupt resumed images restart at zero and oversized partials are evicted', async t => {
  const f = await fixture(t, 300 * 1024);
  const image = { ...f.attachment, mediaType: 'image/png' };
  for (const evict of [false, true]) {
    const offsets: number[] = [];
    let mode: 'interrupt' | 'corrupt' | 'ok' = 'interrupt';
    const cache = new ChatAttachmentCache(f.directory, () => 'owner', async (_workspace, { offset, length }) => {
      offsets.push(offset);
      if (mode === 'interrupt' && offset) throw new ChatImageConnectionError();
      const bytes = mode === 'corrupt' && offset ? Buffer.alloc(length) : f.bytes.subarray(offset, offset + length);
      return { attachment: image, offset, base64: bytes.toString('base64'), eof: offset + length === image.size };
    }, evict ? 1 : undefined);
    const workspace = String(evict);
    const requestId = uuidv7();
    await assert.rejects(cache.prepare(workspace, requestId, image), ChatImageConnectionError);
    if (!evict) {
      mode = 'corrupt';
      await assert.rejects(cache.prepare(workspace, requestId, image), /verification/);
    }
    mode = 'ok';
    offsets.length = 0;
    await cache.prepare(workspace, requestId, image);
    assert.equal(offsets[0], 0);
  }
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
