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
    record.request.uploadedImages = [uuidv7()];
    record.previewImages = [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    record.uploadedDocuments = [{ fileId: uuidv7(), name: 'Large.ppt', mediaType: 'application/vnd.ms-powerpoint', size: 11 * 1024 * 1024,
      md5: 'a'.repeat(32), identity: record.identity }];
    record.request.uploadedFiles = record.uploadedDocuments.map(file => file.fileId);
    const first = new FileDeliveryStore(directory, encryption);
    await first.put(record);
    const reopened = new FileDeliveryStore(directory, encryption);
    assert.deepEqual(await reopened.list(record.identity), [record]);
    assert.deepEqual(await reopened.list('another:computer'), []);
    const [folder] = await readdir(path.join(directory, 'outbox'));
    const file = path.join(directory, 'outbox', folder!, `${record.request.id}.enc`);
    // Windows uses ACLs rather than POSIX owner/group permission bits.
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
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

test('versioned shell outbox preserves scope and dispatch uncertainty alongside legacy code drafts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'desktop-shell-outbox-'));
  try {
    const { isShellDelivery } = await import('./deliveryStore.js');
    const first = new FileDeliveryStore(directory, encryption);
    const shell = { version: 2 as const, identity: 'account:computer', workspaceId: 'main', revision: 'rev',
      attempted: true, createdAt: 1, request: { kind: 'shell' as const, id: uuidv7(), repoId: 'repo', checkout: true, command: 'private command' } };
    await first.put(shell);
    const reopened = new FileDeliveryStore(directory, encryption), saved = await reopened.list(shell.identity);
    assert.deepEqual(saved, [shell]); assert.equal(isShellDelivery(saved[0]!), true);
    assert.deepEqual(await reopened.list('another:computer'), []);
    await assert.rejects(reopened.put({ ...shell, attempted: false }), /cannot change/);
    await assert.rejects(reopened.put({ ...shell, request: { ...shell.request, command: 'changed command' } }), /cannot change/);
    await assert.rejects(reopened.put({ ...shell, revision: 'another' }), /cannot change/);
    const [folder] = await readdir(path.join(directory, 'outbox'));
    const file = path.join(directory, 'outbox', folder!, `${shell.request.id}.enc`);
    assert.equal((await readFile(file, 'utf8')).includes('private command'), false);
    const locked = new FileDeliveryStore(directory, { ...encryption, available: async () => false });
    await assert.rejects(locked.put({ ...shell, attempted: false }), /Unlock/);
    assert.deepEqual(await reopened.list(shell.identity), [shell]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
