import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalPairing } from './localPairing.js';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'pairing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const apiUrl = 'https://app.test', apiKey = 'luc_pc_example';
  const config = JSON.stringify({ apiUrl, apiKey, extra: true });
  const put = (file: string, content: string) => writeFile(join(dir, file), content);
  const requests: string[] = [];
  const local = (status = 200) => new LocalPairing(dir, apiUrl, async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + apiKey);
    return Response.json({ id: 'owner' }, { status });
  });
  return { local, put, requests, config, apiKey, apiUrl, dir };
}

test('local identity needs a stable id and authenticated credentials, never the editor name', async t => {
  const f = await fixture(t);
  await f.put('editor-endpoint.json', '{"computerId":"other"}');
  assert.equal((await f.local().identity()).id, undefined);
  const id = randomUUID();
  await f.put('computer-id', id);
  await f.put('config.json', f.config);
  assert.deepEqual(await f.local().identity(), { id, owner: 'owner', configHash: createHash('sha256').update(f.config).digest('hex') });
  assert.deepEqual(f.requests, ['https://app.test/api/users/me']);
  assert.equal((await f.local(401).identity()).owner, undefined);
  await assert.rejects(f.local(503).identity());
});

test('rejects foreign servers and malformed configuration without sending a key', async t => {
  const f = await fixture(t);
  for (const content of [f.config.replace('app.test', 'another.test'), '', '{}']) {
    await f.put('config.json', content);
    await assert.rejects(f.local().identity());
  }
  assert.equal(f.requests.length, 0);
});

test('recovery verifies the exact pending approval against the account', async t => {
  const f = await fixture(t);
  const code = 'A'.repeat(24);
  await f.put('setup-pending.json', JSON.stringify({ code, apiUrl: f.apiUrl, key: f.apiKey }));
  await assert.rejects(f.local().pendingOwner('B'.repeat(24)));
  assert.equal(f.requests.length, 0);
  assert.equal(await f.local().pendingOwner(code), 'owner');
});

test('a revoked key retains owner evidence only for an unchanged config', async t => {
  const f = await fixture(t);
  await f.put('config.json', f.config);
  await f.local().identity();
  assert.equal((await f.local(401).identity()).previousOwner, 'owner');
  await f.put('config.json', f.config + ' ');
  assert.equal((await f.local(401).identity()).previousOwner, undefined);
});

test('identity verification distinguishes remote failures from damaged local files', async t => {
  const f = await fixture(t);
  await f.put('config.json', f.config);
  await assert.rejects(f.local(503).identity(), { reason: 'server' });
  const offline = new LocalPairing(f.dir, f.apiUrl, async () => { throw Error('private request'); });
  await assert.rejects(offline.identity(), { reason: 'network' });
  const malformed = new LocalPairing(f.dir, f.apiUrl, async () => Response.json({ error: 'private response' }));
  await assert.rejects(malformed.identity(), { reason: 'server' });
});
