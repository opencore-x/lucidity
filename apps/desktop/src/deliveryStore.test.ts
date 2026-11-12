import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { FileDeliveryStore, type Delivery } from './deliveryStore.js';

const encryption = { available: async () => true,
  encrypt: async (value: string) => Buffer.from(Buffer.from(value).toString('base64')),
  decrypt: async (value: Buffer) => Buffer.from(value.toString(), 'base64').toString() };
test('outbox preserves exact message IDs and attachment bytes across restarts and isolates identities', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'desktop-outbox-'));
  try {
    const record: Delivery = { identity: 'account:computer', workspaceId: 'main', revision: '0', request: {
      id: uuidv7(), kind: 'code', senderKind: 'human', repoId: 'repo', mode: 'in-place', prompt: 'Private draft', stream: true, queue: true,
      files: [{ name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'JVBERg==' }],
    } };
    const first = new FileDeliveryStore(directory, encryption);
    await first.put(record);
    const reopened = new FileDeliveryStore(directory, encryption);
    assert.deepEqual(await reopened.list(record.identity), [record]);
    assert.deepEqual(await reopened.list('another:computer'), []);
    const [folder] = await readdir(path.join(directory, 'outbox'));
    const file = path.join(directory, 'outbox', folder!, `${record.request.id}.enc`);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await readFile(file, 'utf8')).includes('Private draft'), false);
    await reopened.remove(record.identity, record.request.id);
    assert.deepEqual(await first.list(record.identity), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('encryption failure cannot replace a saved message', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'desktop-outbox-'));
  try {
    const record: Delivery = { identity: 'a:c', workspaceId: 'main', revision: '0', request: {
      id: uuidv7(), kind: 'code', senderKind: 'human', repoId: 'repo', prompt: 'Keep me', stream: true, queue: true,
    } };
    const store = new FileDeliveryStore(directory, encryption); await store.put(record);
    const locked = new FileDeliveryStore(directory, { ...encryption, available: async () => false });
    await assert.rejects(locked.put({ ...record, error: 'changed' }), /Unlock/);
    assert.deepEqual(await store.list(record.identity), [record]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
