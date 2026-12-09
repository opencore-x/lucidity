import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { LocalWorkspaceReader } from './localWorkspace.js';

test('local reads authenticate the paired host, preserve file errors, and fall back safely', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-local-reader-'));
  const token = 'a'.repeat(48);
  let mode = 'ok', calls = 0, fetches = 0;
  const server = createServer((request, response) => {
    calls++;
    assert.equal(request.url, '/editor/read');
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    assert.equal(request.headers['x-lucidity-computer'], 'paired');
    if (mode === 'unavailable') { response.writeHead(404); response.end(); return; }
    if (mode === 'redirect') { response.writeHead(302, { Location: '/elsewhere' }); response.end(); return; }
    if (mode === 'slow') return;
    request.resume();
    request.on('end', () => {
      if (mode === 'missing') { response.writeHead(400); response.end(JSON.stringify({ error: 'File no longer exists.' })); }
      else response.end(JSON.stringify({ computerId: mode === 'wrong-host' ? 'another' : 'paired', result: { text: 'local file' } }));
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  await writeFile(join(directory, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'paired', port: address.port }));
  await writeFile(join(directory, 'chat-token'), token, { mode: 0o600 });
  const read = { repoId: 'repo', checkout: true, operation: { action: 'read' as const, path: 'file.txt' } };
  const reader = () => new LocalWorkspaceReader({ directory, timeoutMs: mode === 'slow' ? 30 : 1_000,
    fetch: (...args) => { fetches++; return fetch(...args); } });
  const local = reader();
  assert.equal(await local.computerId(), 'paired');
  assert.equal(await local.read('different-computer', read), undefined);
  assert.equal(await local.read('paired', { ...read, operation: { action: 'push' } }), undefined);
  assert.equal(calls, 0, 'wrong computers and writes never contact the local service');
  assert.deepEqual(await local.read('paired', read), { result: { text: 'local file' } });
  mode = 'missing';
  await assert.rejects(local.read('paired', read), /File no longer exists/);
  for (mode of ['unavailable', 'redirect', 'wrong-host', 'slow']) {
    const fallback = reader();
    const before: number = calls;
    const attempts = fetches;
    assert.equal(await fallback.read('paired', read), undefined, mode);
    assert.equal(await fallback.read('paired', read), undefined, 'unavailable endpoints are not retried on every read');
    assert.equal(fetches, attempts + 1, 'the transport is attempted once, including a timed-out request');
    // A timeout can cancel before the server receives a request on a busy runner.
    if (mode === 'slow') assert.ok(calls <= before + 1);
    else assert.equal(calls, before + 1, mode);
  }
  await rm(join(directory, 'editor-endpoint.json'));
  assert.equal(await reader().read('paired', read), undefined, 'older hosts use the relay');
  assert.equal(await reader().computerId(), undefined, 'missing local identity cannot merge a same-named remote host');
});

test('repository additions reject remote identities and unavailable or mismatched local replies', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-repository-client-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'local', port: 4321 }));
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  let status = 200, host = 'local', calls = 0;
  const client = new LocalWorkspaceReader({ directory, fetch: async (url, options) => {
    calls++; assert.equal(url, `http://127.0.0.1:4321/editor/${calls === 4 ? 'repository-scan' : 'repositories'}`);
    assert.equal(options?.redirect, 'error');
    assert.deepEqual(JSON.parse(options?.body as string), { paths: ['/chosen'] });
    return new Response(JSON.stringify({ computerId: host, result: [{ id: 'repo', path: '/chosen' }] }), { status });
  } });
  await assert.rejects(client.addRepositories('remote', ['/chosen']), /computer running/); assert.equal(calls, 0);
  assert.deepEqual(await client.addRepositories('local', ['/chosen']), [{ id: 'repo', path: '/chosen' }]);
  status = 404; await assert.rejects(client.addRepositories('local', ['/chosen']), /Update the daemon/);
  status = 200; host = 'other'; await assert.rejects(client.addRepositories('local', ['/chosen']));
  status = 404; await assert.rejects(client.addRepositories('local', ['/chosen'], true), /background agent.*scan folders/);
});

test('setup can refresh a newly installed local identity before the ordinary cache expires', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-setup-identity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const reader = new LocalWorkspaceReader({ directory });
  assert.equal(await reader.computerId(), undefined);
  await writeFile(join(directory, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'installed', port: 4321 }));
  await writeFile(join(directory, 'chat-token'), 'a'.repeat(48));
  assert.equal(await reader.computerId(), undefined, 'ordinary reads keep their cache');
  assert.equal(await reader.computerId(true), 'installed');
});
