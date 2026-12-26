import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { LocalAttachments } from './localAttachments.js';

test('local bytes require a relay proof for this account and selected computer', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'local-attachments-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, 'editor-endpoint.json'),
    JSON.stringify({ version: 1, computerId: 'mac', port: 4321 })
  );
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  let identity: string | undefined = 'alice/mac',
    mints = 0,
    requests = 0,
    status = 200;
  const command = {
    action: 'start' as const,
    fileId: randomUUID(),
    name: 'a.txt',
    mediaType: 'text/plain',
    size: 3,
    md5: 'a'.repeat(32),
  };
  const client = new LocalAttachments({
    directory,
    identity: () => identity,
    mint: async () => {
      mints++;
      return { token: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString() };
    },
    fetch: async (url, init) => {
      requests++;
      assert.equal(url, 'http://127.0.0.1:4321/attachments/upload');
      assert.equal(init?.redirect, 'error');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('X-Lucidity-Attachment-Session'), 'b'.repeat(64));
      assert.equal(headers.get('Authorization'), 'Bearer ' + 'a'.repeat(48));
      assert.equal(headers.get('Origin'), null);
      return Response.json(
        { fileId: command.fileId, offset: 0, ready: false, chunkBytes: 1048576, inFlight: 4 },
        { status }
      );
    },
  });
  assert.equal(await client.upload('remote', command), undefined);
  assert.equal(mints, 0);
  assert.equal(requests, 0);
  assert.equal((await client.upload('mac', command))?.inFlight, 1);
  await client.upload('mac', command);
  assert.equal(mints, 1);
  identity = 'bob/mac';
  await client.upload('mac', command);
  assert.equal(mints, 2, 'an account change requires a fresh relay proof');
  status = 403;
  assert.equal(await client.upload('mac', command), undefined);
  const before = requests;
  assert.equal(await client.upload('mac', command), undefined);
  assert.equal(
    requests,
    before,
    'unavailable loopback backs off and leaves relay fallback to the caller'
  );
  identity = undefined;
  assert.equal(await client.upload('mac', command), undefined);
});

test('a delayed account proof cannot upload bytes after sign-out', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'local-attachment-account-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, 'editor-endpoint.json'),
    JSON.stringify({ version: 1, computerId: 'mac', port: 4321 })
  );
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  let identity: string | undefined = 'alice',
    release!: () => void,
    started!: () => void;
  const pending = new Promise<void>((resolve) => {
      release = resolve;
    }),
    minting = new Promise<void>((resolve) => {
      started = resolve;
    });
  const client = new LocalAttachments({
    directory,
    identity: () => identity,
    mint: async () => {
      started();
      await pending;
      return { token: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString() };
    },
    fetch: async () => {
      throw Error('Must not send bytes after sign-out');
    },
  });
  const uploading = client.upload('mac', { action: 'finish', fileId: randomUUID() });
  await minting;
  identity = undefined;
  release();
  await assert.rejects(uploading, /account or computer changed/);
});

test('source lookup and subsequent local reads share a verified session without a hosted byte read', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'local-source-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'mac', port: 4321 }));
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  const command = { requestId: uuidv7(), attachmentId: uuidv7() };
  const source = { path: '/fixture/Report.txt', dev: 1, ino: 2, birthtimeMs: 123 };
  const routes: string[] = [];
  let mints = 0, available = true, sourceStatus = 404;
  const client = new LocalAttachments({
    directory, identity: () => 'alice/mac', available: () => available,
    mint: async () => { mints++; return { token: 'b'.repeat(64), expiresAt: new Date(Date.now() + 120_000).toISOString() }; },
    fetch: async (url, init) => {
      assert.match(String(url), /^http:\/\/127\.0\.0\.1:4321\/attachments\//);
      const route = String(url).split('/').at(-1)!;
      routes.push(route);
      assert.equal(new Headers(init?.headers).get('X-Lucidity-Attachment-Session'), 'b'.repeat(64));
      if (route === 'source') {
        assert.deepEqual(JSON.parse(String(init?.body)), command);
        return Response.json({ source }, { status: sourceStatus });
      }
      return Response.json({ attachment: { id: command.attachmentId, name: 'Report.txt', mediaType: 'text/plain',
        size: 3, sha256: 'a'.repeat(64), origin: 'generated' }, offset: 0, base64: 'YWJj', eof: true });
    },
  });
  assert.equal(await client.source('other-mac', command), undefined);
  assert.equal(await client.source('mac', command), undefined, 'older daemon can still serve bytes');
  assert.equal((await client.read('mac', { ...command, offset: 0, length: 3 }))?.base64, 'YWJj');
  sourceStatus = 200;
  assert.deepEqual(await client.source('mac', command), source);
  available = false;
  assert.equal(await client.source('mac', command), undefined);
  assert.deepEqual(routes, ['source', 'read', 'source']);
  assert.equal(mints, 1);
});
