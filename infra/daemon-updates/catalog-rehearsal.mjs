import assert from 'node:assert/strict';
import { createPublicKey, sign } from 'node:crypto';
import { activateOrigin } from '../../scripts/desktop-release/hosted-distribution.mjs';
import { catalogOrigin, catalogPath, envelope, sha256 } from './activate-internal-catalog.mjs';

export const fixtureKeys = privateKey => ({ fixture: createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }) });

// Both runners use create-only fixture storage and the same Worker HTTP contract.
export async function rehearseCatalog({ privateKey, token, bucket, request, read, guard }) {
  const keys = fixtureKeys(privateKey);
  const dates = { issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  function signed(sequence, clients) {
    const payload = Buffer.from(JSON.stringify({ schema: 2, channel: 'internal', distributionPaused: false,
      sequence, ...dates, clients, daemons: [] }));
    return JSON.stringify({ keyId: 'fixture', payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') }) + '\n';
  }
  const original = signed(1, []);
  const expected = sha256(original);
  const backupPath = digest => `backups/${digest}.json`;
  const post = (raw, predecessor, authorization = token) => request('/activate', {
    method: 'POST', headers: { Authorization: 'Bearer ' + authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected: predecessor, raw }),
  });
  const assertResponse = async (response, status, body = '') => {
    assert.equal(response.status, status, `Expected fixture HTTP ${status}`);
    assert.equal(await response.text(), body, 'Unexpected fixture response bytes');
  };
  const live = async raw => {
    assert.equal(await bucket.get('internal.json'), raw, 'Fixture bucket has unexpected catalog bytes');
    const served = await read();
    assert.equal(served, raw, 'Fixture Worker must serve the exact bytes in the fixture bucket');
    return envelope(served, keys);
  };

  guard();
  await bucket.assertEmpty();
  await assertResponse(await request(catalogPath), 503);
  guard();
  await bucket.create('internal.json', original);
  await live(original);
  const [left, right] = [signed(2, [{ id: 'fixture-left' }]), signed(2, [{ id: 'fixture-right' }])];
  await assertResponse(await post(left, expected, 'invalid'), 403);
  guard();
  const contenders = await Promise.all([post(left, expected), post(right, expected)]);
  assert.deepEqual(contenders.map(response => response.status).sort(), [200, 409], 'Require one winning write and one conflict');
  const winner = contenders[0].status === 200 ? left : right;
  await Promise.all(contenders.map(response => assertResponse(response, response.status, response.ok ? sha256(winner) : '')));
  assert.equal(await bucket.get(backupPath(expected)), original, 'The first backup must exactly match the predecessor');
  const { clients } = await live(winner);
  const next = signed(3, clients);
  await assertResponse(await post(signed(3, [...clients, { id: 'fixture-stale' }]), expected), 409);
  await live(winner);

  let posts = 0;
  let confirmedBeforeLoss = false;
  await activateOrigin(sha256(winner), next, { DESKTOP_CATALOG_WRITE_TOKEN: token }, guard, {
    async send(url, options) {
      assert.equal(url, catalogOrigin + '/activate');
      posts++;
      await assertResponse(await request('/activate', options), 200, sha256(next));
      confirmedBeforeLoss = true;
      throw Error('fixture transport dropped the response');
    },
    read, verify: raw => envelope(raw, keys),
  });
  assert.equal(posts, 1);
  assert(confirmedBeforeLoss, 'The fixture must exercise response loss after a successful write');
  await live(next);
  const digest = sha256(next);
  assert.equal(await bucket.get(backupPath(sha256(winner))), winner, 'The second backup must exactly match the predecessor');

  const corrupt = 'corrupt fixture backup';
  guard();
  await bucket.create(backupPath(digest), corrupt);
  await assertResponse(await post(signed(4, clients), digest), 409);
  assert.equal(await bucket.get(backupPath(digest)), corrupt, 'The Worker must not overwrite a corrupt backup');
  await live(next);
  for (const method of ['GET', 'HEAD']) {
    for (const hash of [expected, sha256(winner), digest])
      await assertResponse(await request('/' + backupPath(hash), { method }), 404);
    const response = await request(catalogPath, { method });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Lucidity-Catalog'), 'r2-v1');
    await assertResponse(response, 200, method === 'GET' ? next : '');
  }
  guard();
  return { predecessorSha256: expected, winnerSha256: sha256(winner), finalSha256: digest };
}
