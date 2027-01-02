import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { activateOrigin, readCatalogs } from '../../scripts/desktop-release/hosted-distribution.mjs';
import { catalogOrigin, catalogPath, envelope, sha256 } from './activate-internal-catalog.mjs';

test('the catalog Worker preserves one signed winner across competing writes and a lost response', { timeout: 30_000 }, async t => {
  const dependencies = process.env.CATALOG_REHEARSAL_NODE_MODULES;
  assert(dependencies && isAbsolute(dependencies), 'Set the absolute path to the fixture node_modules directory');
  const { Miniflare } = createRequire(join(dependencies, 'miniflare', 'package.json'))('miniflare');
  const token = randomBytes(32).toString('hex');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keys = { fixture: publicKey.export({ type: 'spki', format: 'pem' }) };
  const dates = { issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  function signed(sequence, clients) {
    const payload = Buffer.from(JSON.stringify({ schema: 2, channel: 'internal', distributionPaused: false,
      sequence, ...dates, clients, daemons: [] }));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') }) + '\n';
  }
  const runtime = new Miniflare({
    host: '127.0.0.1', cf: false,
    modules: true, scriptPath: fileURLToPath(new URL('./catalog-worker.mjs', import.meta.url)),
    compatibilityDate: '2026-01-15', compatibilityFlags: ['nodejs_compat'],
    r2Buckets: { CATALOG: 'fixture-catalog' }, r2Persist: false,
    bindings: { CATALOG_WRITE_TOKEN: token, CATALOG_PUBLIC_KEYS: JSON.stringify(keys) },
  });
  t.after(() => runtime.dispose());
  const origin = 'https://catalog-rehearsal.invalid';
  const bucket = await runtime.getR2Bucket('CATALOG');
  const original = signed(1, []);
  const expected = sha256(original);
  const backup = `backups/${expected}.json`;
  assert.equal(await bucket.get('internal.json'), null);
  await bucket.put('internal.json', original);

  const post = (raw, predecessor = expected, authorization = token) => runtime.dispatchFetch(origin + '/activate', {
    method: 'POST', headers: { Authorization: 'Bearer ' + authorization }, body: JSON.stringify({ expected: predecessor, raw }),
  });
  const assertResponse = async (response, status, body = '') => {
    assert.equal(response.status, status);
    assert.equal(await response.text(), body);
  };
  const [left, right] = [signed(2, [{ id: 'fixture-left' }]), signed(2, [{ id: 'fixture-right' }])];
  await assertResponse(await post(left, expected, 'invalid'), 403);
  await bucket.put(backup, 'corrupt fixture');
  await assertResponse(await post(left), 409);
  assert.equal(await (await bucket.get(backup)).text(), 'corrupt fixture');
  assert.equal(await (await bucket.get('internal.json')).text(), original);
  await bucket.delete(backup);

  const contenders = await Promise.all([post(left), post(right)]);
  assert.deepEqual(contenders.map(response => response.status).sort(), [200, 409]);
  const winner = contenders[0].status === 200 ? left : right;
  await Promise.all(contenders.map(response => assertResponse(response, response.status, response.ok ? sha256(winner) : '')));
  assert.equal(await (await bucket.get(backup)).text(), original);
  assert.equal(await (await bucket.get('internal.json')).text(), winner);
  const next = signed(3, envelope(winner, keys).clients);
  await assertResponse(await post(next), 409);
  assert.equal(await (await bucket.get('internal.json')).text(), winner);

  let posts = 0;
  let confirmation;
  const reads = [];
  const routes = ['https://api.lucidity.build', 'https://api.lucidity.my', catalogOrigin].map(base => base + catalogPath);
  await activateOrigin(sha256(winner), next, { DESKTOP_CATALOG_WRITE_TOKEN: token }, () => {}, {
    async send(url, options) {
      assert.equal(url, catalogOrigin + '/activate');
      posts++;
      // Finish the Worker response before simulating a dropped reply at the caller.
      const response = await runtime.dispatchFetch(origin + '/activate', options);
      confirmation = { status: response.status, digest: await response.text() };
      throw Error('fixture transport dropped the response');
    },
    read: () => readCatalogs((url, options) => {
      assert(routes.includes(url));
      reads.push(url);
      return runtime.dispatchFetch(origin + catalogPath, options);
    }),
    verify: raw => envelope(raw, keys),
  });
  assert.equal(posts, 1);
  assert.deepEqual(confirmation, { status: 200, digest: sha256(next) });
  assert.deepEqual(reads.sort(), routes.sort());
  assert.equal(await (await bucket.get('internal.json')).text(), next);
  assert.equal(await (await bucket.get(`backups/${sha256(winner)}.json`)).text(), winner);
  for (const method of ['GET', 'HEAD']) {
    await assertResponse(await runtime.dispatchFetch(`${origin}/${backup}`, { method }), 404);
    const response = await runtime.dispatchFetch(origin + catalogPath, { method });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Lucidity-Catalog'), 'r2-v1');
    await assertResponse(response, 200, method === 'GET' ? next : '');
  }
});
