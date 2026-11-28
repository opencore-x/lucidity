import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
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
