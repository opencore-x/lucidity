import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { discoverHostReadSocket, publishHostReadSocket } from './hostReadDiscovery.js';

test('discovery only accepts the published socket in the owner-private directory', { skip: process.platform !== 'darwin' }, async t => {
  const root = await mkdtemp('/private/tmp/lucidity-socket.');
  const directory = join(root, 'offline-reads');
  const socket = join(directory, 'r-12345678.sock');
  const server = createServer();
  t.after(async () => {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(directory, { mode: 0o700 });
  assert.equal(await discoverHostReadSocket(directory), undefined);
  server.listen(socket);
  await once(server, 'listening');
  await publishHostReadSocket(directory, socket);
  assert.equal(await discoverHostReadSocket(directory), socket);
  await chmod(directory, 0o755);
  await assert.rejects(discoverHostReadSocket(directory), /Unsafe host read path/);
  await chmod(directory, 0o700);
  const descriptor = join(directory, 'socket');
  await writeFile(descriptor, '../outside.sock');
  await assert.rejects(discoverHostReadSocket(directory), /Invalid host read socket name/);
  await rm(descriptor);
  await symlink(socket, descriptor);
  await assert.rejects(discoverHostReadSocket(directory), /Unsafe host read path/);
});
