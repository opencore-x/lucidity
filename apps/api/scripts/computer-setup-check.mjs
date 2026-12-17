// Run alone from apps/api with node --import tsx --test --test-force-exit scripts/computer-setup-check.mjs.
// This resets a disposable local PostgreSQL fixture. Stub only browser sign-in,
// provider discovery, MCP clients and the OS service. Use the real host store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Hono } from 'hono';
import { setTestEnv, ALICE, resetDatabase } from '../src/test/harness.ts';
import desktop from '../../desktop/src/computerSetup.ts';
import identity from '../../desktop/src/localPairing.ts';
import { createSetupServer } from '../../daemon/src/setup/server.ts';
test('Desktop, loopback daemon and PostgreSQL API recover a lost switch response, disconnect and re-pair', async (t) => {
  assert.match(process.env.TEST_DATABASE_URL ?? '', /^postgresql:\/\/fixture@127\.0\.0\.1:\d+\/postgres$/);
  setTestEnv();
  const { db } = await import('../src/lib/db.ts');
  await resetDatabase(db);
  await db.execute("UPDATE users SET clerk_id='clerk_alice' WHERE id='" + ALICE.id + "'");
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('clerkAuth', () => ({ userId: c.req.header('test-clerk') || null }));
    await next();
  });
  app.onError((e, c) => c.json({ error: e.message, code: e.code }, e.statusCode || 500));
  app.route(
    '/api/auth/computers',
    (await import('../src/routes/computerPairing.ts')).createComputerPairingRouter(),
  );
  app.route('/api/computer-setup', (await import('../src/routes/computerSetup.ts')).computerSetupRouter);
  app.route('/api/users', (await import('../src/routes/users.ts')).default);
  const apiUrl = 'https://api.example.com';
  const key = 'luc_pc_' + randomBytes(32).toString('hex');
  const post = async (url, body) =>
    app.request(apiUrl + '/api/auth/computers/' + url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'test-clerk': 'clerk_alice' },
      body: JSON.stringify(body),
    });
  const res = await post('begin', {
    name: 'Desktop',
    desktop: true,
    keyHash: createHash('sha256').update(key).digest('hex'),
    secretHash: randomBytes(32).toString('hex'),
  });
  assert.equal(res.status, 201);
  assert.equal((await post('approve', { code: (await res.json()).code })).status, 200);
  const { computerStore } = await import('../src/room/computers.ts');
  const view = {
    auth: 'signed-in',
    account: ALICE,
    connected: true,
    presence: { computer: null, daemonConnected: false },
  };
  let switches = 0;
  const request = async (url, options) => {
    const path = new URL(url).pathname;
    const r = await app.request(String(url), options);

    if (path.endsWith('/switch') && r.ok && ++switches === 2) throw Error('lost response');
    return r;
  };
  const pairing = async () =>
    await (
      await app.request(apiUrl + '/api/computer-setup', { headers: { Authorization: 'Bearer ' + key } })
    ).json();
  const machine = () => {
    const directory = mkdtempSync(join(tmpdir(), 'computer-acceptance-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const local = new identity.LocalPairing(directory, apiUrl, request);
    const setup = {
      state: async () => ({ available: true, running: false }),
      withSession: async (work) => {
        const s = await createSetupServer({
          app: true,
          directory,
          apiUrl,
          fetch: request,
          clients: { inspect: async () => [], configure: async () => [] },
          providers: async () => [],
          background: {
            install: async () => {
              const info = await pairing();
              assert.equal(info.computerId, readFileSync(join(directory, 'computer-id'), 'utf8').trim());
              const saved = JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8'));
              const observed = await computerStore.observe(ALICE.id, info.computerId, saved.machineName, {
                kind: 'credential',
                hash: createHash('sha256').update(saved.apiKey).digest('hex'),
              });
              assert.equal(observed.pairedAt, info.pairedAt);
              view.presence = { computer: observed, daemonConnected: true };
            },
          },
        });
        try {
          return await work(async (path, body = {}) => {
            const r = await fetch(s.origin + '/api/' + path, {
              method: 'POST',
              headers: { Origin: s.origin, 'Content-Type': 'application/json', 'X-Setup-Token': s.token },
              body: JSON.stringify(body),
            });
            const result = await r.json();

            assert.equal(r.status, 200);
            return result;
          });
        } finally {
          s.server.closeAllConnections();
          await new Promise((resolve) => s.server.close(resolve));
        }
      },
    };
    return new desktop.ComputerSetup({
      apiUrl,
      local,
      fetch: request,
      setup,
      credential: () => key,
      refresh: async () => {},
      view: () => view,
      readyTimeoutMs: 5,
    });
  };
  const a = machine(),
    b = machine();
  await a.start();
  const initial = await b.info();
  assert.equal(initial.verifiedLocal, false);
  const switched = await b.change('switchComputer', { expectedComputerId: initial.computerId, expectedPairedAt: initial.pairedAt });
  assert.equal(switched.status, 'connected', switched.message);
  assert.equal(switches, 2);
  const current = await b.info();
  assert.equal(current.verifiedLocal, true);
  assert.notEqual(current.computerId, initial.computerId);
  const result = await b.change('disconnectComputer', { expectedComputerId: current.computerId, expectedPairedAt: current.pairedAt });
  assert.equal(result.status, 'disconnected');
  assert.deepEqual(await pairing(), {});
  view.presence = { computer: null, daemonConnected: false };
  await a.start();
  assert.equal((await pairing()).computerId, initial.computerId);
  assert.equal(switches, 3);
});
