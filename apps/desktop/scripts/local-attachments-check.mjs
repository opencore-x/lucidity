import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { AttachmentStore } from '../../daemon/src/attachments/store.ts';
import { AttachmentSessions } from '../../daemon/src/attachments/sessions.ts';
import { createChatServer } from '../../daemon/src/chat/server.ts';
import { LocalAttachments } from '../src/localAttachments.ts';
import { ChatAttachmentCache } from '../src/chatAttachments.ts';
import { uploadAttachment } from '../src/attachmentUpload.ts';

test('desktop uploads directly to its daemon and reopens a verified cached attachment offline', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'local-attachment-integration-'));
  const requestId = uuidv7(),
    sessions = new AttachmentSessions();
  const store = new AttachmentStore(join(directory, 'store'), { previews: false });
  const server = createChatServer({
    token: 'a'.repeat(48),
    config: { vaultPath: directory },
    executor: {
      name: 'unused',
      run: async () => {
        throw Error('No inference');
      },
    },
    attachments: {
      store,
      computerId: 'local',
      roots: [directory],
      account: 'unused',
      sessions,
      retained: (id) => id === requestId,
    },
  });
  const stop = async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(() => resolve()));
  };
  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await writeFile(
    join(directory, 'editor-endpoint.json'),
    JSON.stringify({
      version: 1,
      computerId: 'local',
      port: server.address().port,
    })
  );
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  let proofs = 0,
    reads = 0;
  const local = new LocalAttachments({
    directory,
    identity: () => 'account/local',
    mint: async () => {
      proofs++;
      return sessions.mint();
    },
  });
  const bytes = Buffer.alloc(1024 * 1024 + 19, 97),
    fileId = randomUUID();
  await uploadAttachment(
    {
      fileId,
      name: 'notes.txt',
      mediaType: 'text/plain',
      size: bytes.length,
      md5: createHash('md5').update(bytes).digest('hex'),
    },
    {
      request: async (command) => {
        const receipt = await local.upload('local', command);
        assert.ok(receipt, 'the real loopback route accepted the desktop proof');
        return receipt;
      },
      read: (offset, length) => bytes.subarray(offset, offset + length),
      assertActive() {},
    }
  );
  await store.bind([fileId], requestId);
  const [attachment] = await store.references([fileId]);
  assert.ok(attachment);
  const cache = new ChatAttachmentCache(
    join(directory, 'cache'),
    () => 'account/local',
    async (_workspace, command) => {
      reads++;
      const result = await local.read('local', command);
      assert.ok(result);
      return result;
    }
  );
  const first = await cache.prepare('work', requestId, attachment);
  assert.deepEqual(await readFile(first.path), bytes);
  assert.equal(proofs, 1, 'only the account proof needs the relay; bytes remain local');
  assert.equal(reads, 2);
  await stop();
  const offline = await cache.prepare('work', requestId, attachment);
  assert.deepEqual(await readFile(offline.path), bytes);
  assert.equal(reads, 2, 'offline viewing never asks the stopped computer');
});
