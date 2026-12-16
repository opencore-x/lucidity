import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, ALICE, BOB } from '../test/harness.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
describe('account devices', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: ReturnType<(typeof import('../app.js'))['createApp']>['app'];
  const keys = ['luc_pc_alice_one', 'luc_pc_alice_two', 'luc_pc_bob'];
  const request = async (key: string, method: string, path: string, body?: unknown, proof?: string, localProof?: string) => {
    const response = await app.request(`/api/devices${path === '/' ? '' : path}`, { method, headers: {
      Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
      ...(proof ? { 'X-Lucidity-Installation-Proof': proof } : {}),
      ...(localProof ? { 'X-Lucidity-Local-Computer-Proof': localProof } : {}),
    }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() as any };
  };
  beforeEach(async () => {
    setTestEnv();
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (sql: string) => Promise<unknown> });
    const { computerCredentials } = await import('@lucidity/db');
    await db.insert(computerCredentials).values(keys.map((key, index) => ({ id: uuidv7(), userId: index === 2 ? BOB.id : ALICE.id, keyHash: hash(key), name: 'Desktop' })));
    app = (await import('../app.js')).createApp().app;
  });
  test('names, renames, versions and offline inventory survive a new app instance; alerts acknowledge only observed devices', async () => {
    const profile = { name: 'iPhone', kind: 'phone', installationId: 'phone-one', appVersion: '0.18.0' };
    const first = await request(keys[0]!, 'PUT', '/current', profile);
    assert.equal(first.status, 200);
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = await request(keys[1]!, 'PUT', '/current', { ...profile, installationId: 'phone-two' });
    assert.equal(second.body.name, 'iPhone 2');
    assert.equal((await request(keys[0]!, 'PATCH', `/${first.body.id}`, { name: 'Travel phone' })).status, 204);
    await request(keys[0]!, 'PUT', '/current', profile);
    app = (await import('../app.js')).createApp().app;
    const result = await request(keys[0]!, 'GET', '/');
    assert.equal(result.body.devices.length, 2);
    assert.equal(result.body.devices[0].name, 'Travel phone');
    assert.equal(result.body.devices[0].connected, false);
    assert.equal(result.body.devices[0].current, true);
    assert.equal(result.body.devices[0].appVersion, '0.18.0');
    assert.deepEqual(result.body.newDevices, [second.body.id]);
    await request(keys[0]!, 'POST', '/reviewed', { through: result.body.devices[1].createdAt });
    assert.deepEqual((await request(keys[0]!, 'GET', '/')).body.newDevices, []);
    await request(keys[0]!, 'POST', '/reviewed', { through: '2000-01-01T00:00:00.000Z' });
    assert.deepEqual((await request(keys[0]!, 'GET', '/')).body.newDevices, []);
    assert.equal('principal' in result.body.devices[0], false);
  });
  test('other accounts cannot list, rename, or remove a device; same installation id is not authentication', async () => {
    const first = await request(keys[0]!, 'PUT', '/current', { name: 'Mac mini', kind: 'desktop', installationId: 'same' });
    assert.equal((await request(keys[2]!, 'GET', '/')).body.devices.length, 0);
    assert.equal((await request(keys[2]!, 'PATCH', `/${first.body.id}`, { name: 'Hijack' })).status, 404);
    assert.equal((await request(keys[2]!, 'DELETE', `/${first.body.id}`)).status, 404);
    const bob = await request(keys[2]!, 'PUT', '/current', { name: 'Mac mini', kind: 'desktop', installationId: 'same' });
    assert.notEqual(bob.body.id, first.body.id);
    assert.equal((await request(keys[0]!, 'GET', '/')).body.devices.length, 1);
  });
  test('removal revokes the credential, closes sockets and prevents re-registration without deleting account data', async () => {
    const { EventEmitter } = await import('node:events');
    const { trackDevice } = await import('../room/deviceSockets.js');
    let closed = false;
    const socket = Object.assign(new EventEmitter(), { readyState: 1, close: () => { closed = true; } });
    trackDevice(hash(keys[1]!), socket as never);
    const first = await request(keys[0]!, 'PUT', '/current', { name: 'Mac', kind: 'desktop', installationId: 'mac' });
    const second = await request(keys[1]!, 'PUT', '/current', { name: 'iPad', kind: 'tablet', installationId: 'ipad' });
    assert.equal((await request(keys[0]!, 'DELETE', `/${second.body.id}`)).status, 204);
    assert.equal(closed, true);
    assert.equal((await request(keys[1]!, 'GET', '/')).status, 401);
    assert.equal((await request(keys[1]!, 'PUT', '/current', { name: 'iPad', kind: 'tablet', installationId: 'new-id' })).status, 401);
    assert.equal((await request(keys[0]!, 'GET', '/')).body.devices[0].id, first.body.id);
    assert.equal((await app.request('/api/users/me', { headers: { Authorization: `Bearer ${keys[0]}` } })).status, 200);
  });
  test('real daemon hello persists computer identity and version without relying on phone query fields', async () => {
    const { serve } = await import('@hono/node-server');
    const { WebSocket } = await import('ws');
    const instance = (await import('../app.js')).createApp();
    let server: ReturnType<typeof serve>;
    const port = await new Promise<number>(resolve => {
      server = serve({ fetch: instance.app.fetch, hostname: '127.0.0.1', port: 0 }, info => resolve(info.port));
      instance.injectWebSocket(server);
    });
    let latestPresence: any;
    const phone = new WebSocket(`ws://127.0.0.1:${port}/api/room?role=phone&device=phone-observer&deviceName=iPhone&deviceKind=phone`, { headers: { Authorization: `Bearer ${keys[0]}` } });
    phone.on('message', data => { const message = JSON.parse(String(data)); if (message.type === 'presence') latestPresence = message; });
    await new Promise<void>((resolve, reject) => { phone.once('open', resolve); phone.once('error', reject); });
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/room?role=daemon&machine=Mac%20mini`, { headers: {
      Authorization: `Bearer ${ALICE.key}`, 'X-Lucidity-Installation-Proof': 'a'.repeat(64),
    } });
    try {
      await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      socket.send(JSON.stringify({ type: 'computer_hello', id: 'daemon-install', name: 'Mac mini', runtime: {
        protocol: 1, appVersion: '0.9.6', features: [], permissions: [], providers: { claude: { auth: 'unknown', allowance: 'unknown' }, codex: { auth: 'unknown', allowance: 'unknown' } }, defaults: { chat: 'claude', code: 'codex' },
      } }));
      let device: any;
      for (let i = 0; i < 80; i++) {
        device = (await request(keys[0]!, 'GET', '/')).body.devices.find((row: any) => row.installationId === 'daemon-install');
        if (device?.appVersion === '0.9.6') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(device?.name, 'Mac mini');
      assert.equal(device?.role, 'computer');
      assert.equal(device?.appVersion, '0.9.6');
      assert.equal(device?.installationGroupId, device?.id);
      assert.equal(device?.connected, true);
      for (let i = 0; i < 80 && latestPresence?.computer?.id !== 'daemon-install'; i++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(latestPresence?.computer?.id, 'daemon-install');
      const closed = new Promise(resolve => socket.once('close', resolve));
      assert.equal((await request(keys[0]!, 'DELETE', `/${device.id}`)).status, 204);
      await closed;
      for (let i = 0; i < 80 && latestPresence?.computer !== null; i++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(latestPresence?.computer, null, 'removed computer must disappear from the control header');
      assert.equal((await request(ALICE.key, 'PUT', '/current', { name: 'Computer', kind: 'desktop', installationId: 'other' })).status, 401);
    } finally { phone.terminate(); socket.terminate(); server!.close(); }
  });
  test('concurrent registration allocates distinct readable names', async () => {
    const results = await Promise.all(keys.slice(0, 2).map((key, index) => request(key, 'PUT', '/current', { name: 'iPhone', kind: 'phone', installationId: `phone-${index}` })));
    assert.deepEqual(results.map(result => result.body.name).sort(), ['iPhone', 'iPhone 2']);
  });
  test('only independently proven sign-ins converge on the installation and inherit its review state', async () => {
    const { db } = await import('../lib/db.js');
    const { computerCredentials } = await import('@lucidity/db');
    const observer = 'luc_pc_alice_observer', spoof = 'luc_pc_alice_spoof', repeat = 'luc_pc_alice_repeat', retry = 'luc_pc_alice_retry';
    await db.insert(computerCredentials).values([observer, spoof, repeat, retry].map(key => ({
      id: uuidv7(), userId: ALICE.id, keyHash: hash(key), name: 'Fixture',
    })));
    await request(observer, 'PUT', '/current', { name: 'iPad', kind: 'tablet', installationId: 'observer' });
    const profile = { name: 'iPhone 14', kind: 'phone', installationId: 'public-iphone-id' };
    const proof = 'a'.repeat(64);
    const first = (await request(keys[0]!, 'PUT', '/current', profile)).body;
    const unproven = (await request(keys[1]!, 'PUT', '/current', profile)).body;
    assert.deepEqual((await request(observer, 'GET', '/')).body.newDevices, [first.id, unproven.id]);
    await request(keys[0]!, 'PATCH', `/${first.id}`, { name: 'Travel iPhone' });
    await request(keys[0]!, 'PUT', '/current', profile, proof);
    assert.deepEqual((await request(observer, 'GET', '/')).body.newDevices, [first.id, unproven.id],
      'proof on a current session does not silently attach another legacy session');
    await request(keys[1]!, 'PUT', '/current', profile, proof);
    const other = (await request(spoof, 'PUT', '/current', profile, 'b'.repeat(64))).body;
    const before = (await request(observer, 'GET', '/')).body;
    assert.deepEqual(before.newDevices, [first.id, other.id]);
    const known = before.devices.filter((row: any) => row.installationGroupId === first.id);
    assert.deepEqual(known.map((row: any) => row.id).sort(), [first.id, unproven.id].sort());
    assert.ok(known.every((row: any) => row.name === 'Travel iPhone'));
    assert.ok(known.every((row: any) => row.createdAt === known[0].createdAt));
    assert.ok(known.every((row: any) => 'signedInAt' in row));
    assert.doesNotMatch(JSON.stringify(before), new RegExp(proof + '|' + hash(proof)));

    await request(retry, 'PUT', '/current', profile, proof);
    assert.deepEqual((await request(retry, 'GET', '/')).body.newDevices, [other.id],
      'recognized re-sign-in keeps another installation pending');
    const through = before.devices.find((row: any) => row.id === other.id).createdAt;
    await request(keys[1]!, 'POST', '/reviewed', { through });
    const third = (await request(repeat, 'PUT', '/current', { ...profile, appVersion: '0.20.0' }, proof)).body;
    const after = (await request(repeat, 'GET', '/')).body;
    assert.deepEqual(after.newDevices, []);
    assert.equal(after.devices.find((row: any) => row.id === third.id).installationGroupId, first.id);
    assert.equal((await request(observer, 'GET', '/')).body.newDevices.includes(third.id), false);
    await request(spoof, 'PUT', '/current', profile, proof);
    assert.equal((await request(spoof, 'GET', '/')).body.devices.find((row: any) => row.current).installationGroupId, other.id,
      'a bound session cannot rebadge its installation');
    const bob = (await request(keys[2]!, 'PUT', '/current', profile, proof)).body;
    assert.equal((await request(keys[2]!, 'GET', '/')).body.devices[0].installationGroupId, bob.id);
  });

  test('removal keeps a tombstone and the next authenticated registration is new when the group is gone', async () => {
    const proof = 'c'.repeat(64);
    const profile = { name: 'Studio computer', kind: 'desktop', installationId: 'studio' };
    const first = (await request(keys[0]!, 'PUT', '/current', profile, proof)).body;
    await request(keys[1]!, 'PUT', '/current', { ...profile, installationId: 'other' });
    assert.equal((await request(keys[1]!, 'DELETE', `/${first.id}`)).status, 204);
    assert.equal((await request(keys[0]!, 'PUT', '/current', profile, proof)).status, 401);
    const { db } = await import('../lib/db.js');
    const { computerCredentials } = await import('@lucidity/db');
    const replacement = 'luc_pc_alice_replacement';
    await db.insert(computerCredentials).values({ id: uuidv7(), userId: ALICE.id, keyHash: hash(replacement), name: 'Desktop' });
    const fresh = (await request(replacement, 'PUT', '/current', profile, proof)).body;
    const roster = (await request(keys[1]!, 'GET', '/')).body;
    assert.deepEqual(roster.newDevices, [fresh.id]);
    assert.equal(roster.devices.find((row: any) => row.id === fresh.id).installationGroupId, fresh.id);
  });

  test('desktop co-location requires the paired host proof and leaves the access sign-in independently pending', async () => {
    const { registerDevice } = await import('../lib/accountDevices.js');
    const host = await registerDevice(ALICE.id, { principal: hash(ALICE.key), authKind: 'api-key', legacy: false },
      { name: 'Mac mini', kind: 'desktop', installationId: 'agent' }, 'computer', { installation: 'd'.repeat(64) });
    const rekeyed = await registerDevice(ALICE.id, { principal: hash('fixture-paired-key'), authKind: 'credential', legacy: false },
      { name: 'Mac mini', kind: 'desktop', installationId: 'agent' }, 'computer', { installation: 'd'.repeat(64) });
    assert.equal(rekeyed.installationGroupId, host.id);
    assert.notEqual(rekeyed.id, host.id);
    await request(keys[1]!, 'PUT', '/current', { name: 'iPad', kind: 'tablet', installationId: 'observer' });
    const profile = { name: 'Mac mini', kind: 'desktop', installationId: 'app', localComputerId: 'agent' };
    const access = (await request(keys[0]!, 'PUT', '/current', profile, 'e'.repeat(64), 'f'.repeat(64))).body;
    assert.equal((await request(keys[1]!, 'GET', '/')).body.devices.find((row: any) => row.id === access.id).computerGroupId, undefined);
    await request(keys[0]!, 'PUT', '/current', profile, 'e'.repeat(64), 'd'.repeat(64));
    const roster = (await request(keys[1]!, 'GET', '/')).body;
    assert.equal(roster.devices.find((row: any) => row.id === access.id).computerGroupId, host.id);
    assert.deepEqual(roster.newDevices, [access.id]);
  });
  test('control presence prefers the connected sign-in when two sign-ins share an installation', async () => {
    const { serve } = await import('@hono/node-server');
    const { WebSocket } = await import('ws');
    const { refreshDevicePresence } = await import('../room/index.js');
    await request(keys[0]!, 'PUT', '/current', { name: 'Old phone', kind: 'phone', installationId: 'same-phone' });
    const instance = (await import('../app.js')).createApp();
    let server: ReturnType<typeof serve>;
    const port = await new Promise<number>(resolve => {
      server = serve({ fetch: instance.app.fetch, hostname: '127.0.0.1', port: 0 }, info => resolve(info.port));
      instance.injectWebSocket(server);
    });
    let latest: any;
    const phone = new WebSocket(`ws://127.0.0.1:${port}/api/room?role=phone&device=same-phone&deviceName=Current%20phone&deviceKind=phone`, { headers: { Authorization: `Bearer ${keys[1]}` } });
    phone.on('message', data => { const message = JSON.parse(String(data)); if (message.type === 'presence') latest = message; });
    try {
      await new Promise<void>((resolve, reject) => { phone.once('open', resolve); phone.once('error', reject); });
      await request(keys[0]!, 'PUT', '/current', { name: 'Old phone', kind: 'phone', installationId: 'same-phone' });
      latest = undefined;
      await refreshDevicePresence(ALICE.id);
      for (let i = 0; i < 80 && !latest; i++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.deepEqual(latest.devices.filter((device: any) => device.id === 'same-phone'), [{ id: 'same-phone', name: 'Current phone', kind: 'phone', connected: true }]);
    } finally { phone.terminate(); server!.close(); }
  });
  test('legacy API keys cannot manage account devices', async () => {
    assert.equal((await request(ALICE.key, 'GET', '/')).status, 401);
    assert.equal((await request(keys[0]!, 'PUT', '/current', { name: '', kind: 'desktop', installationId: 'mac' })).status, 400);
  });
  test('failed remote revocation keeps access; a retry accepts an already revoked Clerk session', async () => {
    const { registerDevice, removeAccountDevice, assertDeviceAllowed } = await import('../lib/accountDevices.js');
    const auth = { principal: hash('retry-session'), authKind: 'clerk' as const, sessionId: 'sess_retry', legacy: false };
    const device = await registerDevice(ALICE.id, auth, { name: 'Phone', kind: 'phone', installationId: 'retry' });
    const previous = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response('{}', { status: 503 });
      await assert.rejects(removeAccountDevice(ALICE.id, device.id), /Could not revoke/);
      await assertDeviceAllowed(auth.principal);
      globalThis.fetch = async (_url, init) => init?.method === 'POST'
        ? new Response('{}', { status: 400 }) : Response.json({ status: 'revoked' });
      await removeAccountDevice(ALICE.id, device.id);
      await assert.rejects(assertDeviceAllowed(auth.principal), /removed/);
    } finally { globalThis.fetch = previous; }
  });
  test('removal disables linked pushes and Live Activities while preserving another device', async () => {
    const { db } = await import('../lib/db.js');
    const { reminderDevices, codingActivities, eq } = await import('@lucidity/db');
    const { registerDevice, removeAccountDevice } = await import('../lib/accountDevices.js');
    const reminderId = uuidv7(), otherId = uuidv7();
    await db.insert(reminderDevices).values([
      { id: reminderId, userId: ALICE.id, pushToken: 'ExponentPushToken[removed]', appId: 'com.lucidity.app' },
      { id: otherId, userId: ALICE.id, pushToken: 'ExponentPushToken[kept]', appId: 'com.lucidity.app' },
    ]);
    const auth = { principal: hash('push-session'), authKind: 'clerk' as const, sessionId: 'sess_push', legacy: false };
    const device = await registerDevice(ALICE.id, auth, { name: 'Phone', kind: 'phone', installationId: 'push', reminderDeviceId: reminderId });
    await db.insert(codingActivities).values({ id: uuidv7(), userId: ALICE.id, clerkUserId: 'user_test', sessionId: 'sess_push', computerId: 'computer', appId: 'com.lucidity.app', environment: 'sandbox', keyHash: hash('activity'), expiresAt: new Date(Date.now() + 60000) });
    const previous = globalThis.fetch;
    globalThis.fetch = async () => Response.json({});
    try { await removeAccountDevice(ALICE.id, device.id); } finally { globalThis.fetch = previous; }
    const rows = await db.select().from(reminderDevices).where(eq(reminderDevices.userId, ALICE.id));
    assert.equal(rows.find(row => row.id === reminderId)?.disabled, true);
    assert.equal(rows.find(row => row.id === otherId)?.disabled, false);
    assert.equal((await db.select().from(codingActivities).where(eq(codingActivities.userId, ALICE.id))).length, 0);
  });
  test('removing an old sign-in preserves a newer notification owner and cannot link another account’s device', async () => {
    const { db } = await import('../lib/db.js');
    const { reminderDevices, eq } = await import('@lucidity/db');
    const { registerDevice, removeAccountDevice } = await import('../lib/accountDevices.js');
    const reminderId = uuidv7(), bobId = uuidv7();
    await db.insert(reminderDevices).values([
      { id: reminderId, userId: ALICE.id, pushToken: 'ExponentPushToken[newowner]', appId: 'com.lucidity.app' },
      { id: bobId, userId: BOB.id, pushToken: 'ExponentPushToken[bob]', appId: 'com.lucidity.app' },
    ]);
    const oldAuth = { principal: hash(keys[0]!), authKind: 'credential' as const, legacy: false };
    const newAuth = { principal: hash(keys[1]!), authKind: 'credential' as const, legacy: false };
    const old = await registerDevice(ALICE.id, oldAuth, { name: 'Phone', kind: 'phone', installationId: 'same-phone', reminderDeviceId: reminderId });
    await registerDevice(ALICE.id, newAuth, { name: 'Phone', kind: 'phone', installationId: 'same-phone', reminderDeviceId: reminderId });
    await registerDevice(ALICE.id, oldAuth, { name: 'Phone', kind: 'phone', installationId: 'same-phone', reminderDeviceId: bobId });
    await removeAccountDevice(ALICE.id, old.id);
    await assert.rejects(registerDevice(ALICE.id, oldAuth, { name: 'Phone', kind: 'phone', installationId: 'same-phone', reminderDeviceId: reminderId }), /removed/);
    const [saved] = await db.select().from(reminderDevices).where(eq(reminderDevices.id, reminderId));
    assert.equal(saved?.disabled, false);
    assert.equal(saved?.sessionPrincipal, newAuth.principal);
    const [bob] = await db.select().from(reminderDevices).where(eq(reminderDevices.id, bobId));
    assert.equal(bob?.disabled, false);
    assert.equal(bob?.sessionPrincipal, null);
  });
  test('a removed Clerk session cannot mint a replacement API key', async () => {
    const { Hono } = await import('hono');
    const { accountDevices } = await import('@lucidity/db');
    const { db } = await import('../lib/db.js');
    const { isAppError } = await import('../lib/errors.js');
    const router = (await import('./apiKey.js')).default;
    const issuer = 'https://fixture.clerk.test', sessionId = 'sess_removed';
    await db.insert(accountDevices).values({ id: uuidv7(), userId: ALICE.id, principal: hash(`${issuer}:${sessionId}`), authKind: 'clerk', sessionId, installationId: 'removed', name: 'Phone', kind: 'phone', role: 'access', revokedAt: new Date() });
    const fixture = new Hono();
    fixture.use('*', async (c, next) => {
      c.set('clerkAuth' as never, (() => ({ userId: 'fixture', sessionId, sessionClaims: { iss: issuer } })) as never);
      await next();
    });
    fixture.onError((error, c) => isAppError(error) ? c.json({ code: error.code }, error.statusCode) : c.json({ error: 'unexpected' }, 500));
    fixture.route('/key', router);
    const response = await fixture.request('/key', { method: 'POST' });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'DEVICE_REVOKED');
  });
  test('Clerk session revocation uses the saved issuer and keeps a tombstone against unexpired tokens', async () => {
    const { registerDevice, removeAccountDevice, assertDeviceAllowed } = await import('../lib/accountDevices.js');
    const principal = { principal: hash('issuer:session'), authKind: 'clerk' as const, sessionId: 'sess_test', legacy: false };
    const profile = { name: 'iPad', kind: 'tablet' as const, installationId: 'tablet' };
    const device = await registerDevice(ALICE.id, principal, profile);
    const previous = globalThis.fetch;
    let url = '';
    globalThis.fetch = async input => { url = String(input); return new Response('{}', { status: 200 }); };
    try { await removeAccountDevice(ALICE.id, device.id); } finally { globalThis.fetch = previous; }
    assert.equal(url, 'https://api.clerk.com/v1/sessions/sess_test/revoke');
    await assert.rejects(assertDeviceAllowed(principal.principal), /removed/);
    await assert.rejects(registerDevice(ALICE.id, principal, profile), /removed/);
  });
});
