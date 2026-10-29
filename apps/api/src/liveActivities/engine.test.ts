import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { CodingActivitySnapshot } from '@lucidity/shared';
import { CodingActivityRelay, activityState, activityPayload } from './engine.js';
import { activityPushHeaders, apnsAuthorization } from './apns.js';
const snapshot = (revision = 1): CodingActivitySnapshot => ({ type: 'coding_activity', protocol: 1, computerId: 'mac', revision,
  sessions: Array.from({ length: 5 }, (_, n) => ({ id: `00000000-0000-4000-8000-00000000000${n}`,
    repoId: 'repo', workerId: null, title: `Session ${n}`, phase: n === 4 ? 'needs_input' : 'working', startedAt: 1, updatedAt: n + 1 })) });
test('APNs state stays bounded, puts input first, marks disconnected stale and ends only when empty', () => {
  const state = activityState(snapshot(), false, 100);
  assert.equal(state.total, 5); assert.equal(state.sessions.length, 3);
  assert.equal(state.sessions[0]?.phase, 'needs_input');
  assert.equal(activityPayload(state, 120).aps['stale-date'], 120);
  assert.equal(activityPayload(state, 120).aps.event, 'update');
  assert.equal(activityPayload(activityState({ ...snapshot(), sessions: [] }, true, 100), 120).aps.event, 'end');
  const worst = snapshot(); worst.sessions = worst.sessions.map(s => ({ ...s, title: '🟢'.repeat(80), repoId: '🟢'.repeat(80) }));
  assert.ok(Buffer.byteLength(JSON.stringify(activityPayload(activityState(worst, true, 100), 100))) < 4096);
});
test('relay ignores old revisions/late disconnects and marks absent heartbeats stale', async () => {
  let now = 100; const deliveries: unknown[] = [];
  const relay = new CodingActivityRelay(async (...args) => { deliveries.push(args); }, () => now, 100000);
  const first = {}, replacement = {};
  assert.ok(relay.accept('user', first, snapshot(2)));
  assert.equal(relay.accept('user', first, snapshot(1)), false);
  relay.accept('user', replacement, snapshot()); relay.disconnect('user', first);
  assert.equal(relay.current('user')?.state.connected, true);
  now += 181; assert.equal(relay.current('user')?.state.connected, false);
  await relay.flush('user'); assert.equal(deliveries.length, 1);
  relay.forget('user'); assert.equal(relay.current('user'), null);
});
test('APNs uses an ES256 provider signature and the dedicated activity topic', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwt = apnsAuthorization({ keyId: 'KEY', teamId: 'TEAM', privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }, 100000);
  const [header, body, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(body!, 'base64url').toString()), { iss: 'TEAM', iat: 100 });
  assert.ok(verify('sha256', Buffer.from(`${header}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url')));
  const headers = activityPushHeaders({ appId: 'com.lucidity.app', environment: 'production', pushToken: 'abc' }, jwt, 100);
  assert.equal(headers['apns-topic'], 'com.lucidity.app.push-type.liveactivity');
  assert.equal(headers['apns-push-type'], 'liveactivity');
});
