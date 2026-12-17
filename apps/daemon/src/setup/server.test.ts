import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { request as httpRequest } from 'node:http';
import {
  createSetupServer,
  setupApiUrl,
  writeNewSetupConfig,
} from './server.js';
import { setupScript } from './page.js';

it('desktop re-pair binds an account and computer and only replaces the verified credential', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-setup-reconnect-'));
  const path = join(directory, 'config.json');
  const pendingPath = join(directory, 'setup-pending.json');
  const apiUrl = 'https://setup.example';
  const accountId = randomUUID();
  const installedId = randomUUID();
  const original = { apiUrl, apiKey: 'luc_original', machineName: 'Office PC',
    chatProvider: 'codex', scheduledWork: true, repos: [{ id: 'private', path: '/test' }], unknown: null };
  const raw = JSON.stringify(original) + '\n';
  const hash = createHash('sha256').update(raw).digest('hex');
  writeFileSync(path, raw);
  writeFileSync(join(directory, 'computer-id'), installedId);
  let beginCount = 0;
  let poll: 'approved' | 'pending' | 'offline' = 'pending';
  let serviceStarts = 0;
  const options = {
    directory, apiUrl, app: true, background: { install: async () => { serviceStarts++; } },
    providers: async () => { assert.fail('Re-pair should skip provider inspection'); },
    fetch: async (_input: unknown, init?: RequestInit) => {
      if (String(_input).endsWith('/begin')) {
        beginCount++;
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body.setup, { accountId, computerId: installedId });
        assert.equal(body.name, original.machineName);
        assert.match(body.secretHash, /^[a-f0-9]{64}$/);
        assert.match(body.keyHash, /^[a-f0-9]{64}$/);
        return Response.json({ id: randomUUID(), code: 'ABCDEF012345ABCDEF012345',
          expiresAt: new Date(Date.now() + 60_000).toISOString() });
      }
      assert.ok(String(_input).endsWith('/poll'));
      if (poll === 'offline') throw new Error('Fixture network unavailable');
      return Response.json({ status: poll });
    },
  };
  let setup = await createSetupServer({ ...options, app: false });
  const close = async () => {
    setup.server.closeAllConnections();
    await new Promise<void>(resolve => setup.server.close(() => resolve()));
  };
  t.after(async () => { await close(); rmSync(directory, { recursive: true, force: true }); });
  const call = (action: string, body: unknown = {}) => fetch(`${setup.origin}/api/${action}`, {
    method: 'POST', headers: { Origin: setup.origin, 'Content-Type': 'application/json',
      'X-Setup-Token': setup.token }, body: JSON.stringify(body),
  });
  const request = { replaceConfigHash: hash, accountId };
  assert.equal((await call('begin', request)).status, 400);
  assert.equal(beginCount, 0);
  await close();

  setup = await createSetupServer(options);
  assert.equal((await call('begin', { accountId })).status, 400);
  assert.equal((await call('begin', { replaceConfigHash: hash })).status, 400);
  assert.equal((await call('begin', { ...request, replaceConfigHash: '0'.repeat(64) })).status, 400);
  assert.equal((await call('begin', request)).status, 200);
  assert.equal((await call('finish')).status, 400);
  assert.equal((await call('start-background')).status, 400);
  assert.equal(serviceStarts, 0);
  assert.equal(readFileSync(path, 'utf8'), raw);
  await close();

  setup = await createSetupServer(options);
  const recovered = await (await call('state')).json();
  assert.equal(recovered.accountId, accountId);
  assert.equal(recovered.code, 'ABCDEF012345ABCDEF012345');
  assert.equal((await call('begin', { ...request, accountId: randomUUID(), restart: true })).status, 400);
  assert.equal((await call('begin', request)).status, 200);
  assert.equal(beginCount, 1);
  poll = 'offline';
  assert.equal((await call('finish')).status, 400);
  assert.ok(existsSync(pendingPath));
  poll = 'approved';
  writeFileSync(path, raw.trim());
  assert.equal((await call('finish')).status, 400);
  assert.equal(readFileSync(path, 'utf8'), raw.trim());
  assert.ok(existsSync(pendingPath));
  writeFileSync(path, raw);
  const receipt = readFileSync(pendingPath);
  const finish = await call('finish', { provider: 'claude', tasks: false, clients: ['codex'] });
  assert.deepEqual(await finish.json(), { ok: true, clients: [], backgroundPending: true });
  const { apiKey, ...settings } = JSON.parse(readFileSync(path, 'utf8'));
  assert.match(apiKey, /^luc_pc_[a-f0-9]{64}$/);
  const { apiKey: _old, ...expected } = original;
  assert.deepEqual(settings, expected);
  assert.equal(readFileSync(join(directory, 'computer-id'), 'utf8'), installedId);
  assert.equal(existsSync(pendingPath), false);
  await close();
  writeFileSync(pendingPath, receipt);
  setup = await createSetupServer(options);
  assert.equal((await (await call('state')).json()).code, undefined);
  assert.equal(existsSync(pendingPath), false);
  assert.equal((await call('start-background')).status, 200);
  assert.equal(serviceStarts, 1);
});

it('accepts only HTTPS or explicit loopback API origins', () => {
  assert.equal(
    setupApiUrl('https://api.lucidity.my/'),
    'https://api.lucidity.my',
  );
  assert.equal(setupApiUrl('http://127.0.0.1:4411'), 'http://127.0.0.1:4411');
  for (const value of [
    'http://example.com',
    'https://u:p@example.com',
    'https://example.com/path',
    'file:///tmp/a',
    'https://example.com#secret',
  ])
    assert.throws(() => setupApiUrl(value));
});
it('never overwrites an existing configuration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-config-'));
  try {
    writeNewSetupConfig(dir, { original: true });
    assert.throws(() => writeNewSetupConfig(dir, { replacement: true }));
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')),
      { original: true },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('browser script parses', () => {
  new Script(setupScript);
});
it('authenticates local requests, resumes pairing, verifies approval and writes choices', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-flow-'));
  let approved = false;
  const configuredClients: string[][] = [];
  const fixtureFetch: typeof fetch = async (input, init) => {
    const path = String(input).split('/').pop();
    const value =
      path === 'begin'
        ? {
            id: '01900000-0000-7000-8000-000000000099',
            code: 'ABCDEF012345ABCDEF012345',
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          }
        : path === 'poll'
          ? {
              status: approved ? 'approved' : 'pending',
              account: { email: 'tester@example.test', name: 'Tester' },
            }
          : { ok: true };
    assert.ok(!String(input).includes('luc_pc_'));
    if (path === 'begin')
      assert.equal(
        Object.keys(JSON.parse(String(init?.body))).includes('key'),
        false,
      );
    return new Response(JSON.stringify(value), {
      status: path === 'begin' ? 201 : 200,
    });
  };
  const options = {
    directory: dir,
    fetch: fixtureFetch,
    clients: {
      inspect: async () => [],
      configure: async (ids: Array<'claude' | 'codex'>) => {
        assert.equal(approved, true);
        assert.equal(existsSync(join(dir, 'config.json')), true);
        configuredClients.push(ids);
        throw new Error('Fixture client write failure');
      },
    },
    providers: async () => [
      {
        id: 'codex' as const,
        label: 'Codex',
        auth: 'authenticated',
        message: '',
      },
    ],
  };
  let setup = await createSetupServer(options);
  const call = (
    path: string,
    body: unknown = {},
    headers: Record<string, string> = {},
  ) =>
    fetch(setup.origin + '/api/' + path, {
      method: 'POST',
      headers: {
        Origin: setup.origin,
        'X-Setup-Token': setup.token,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  try {
    await assert.rejects(() => createSetupServer(options), /already open/);
    assert.equal(
      (await call('state', {}, { Origin: 'https://evil.example' })).status,
      403,
    );
    assert.equal(
      (await call('state', {}, { 'X-Setup-Token': '0'.repeat(64) })).status,
      403,
    );
    const hostStatus = await new Promise<number | undefined>(
      (resolve, reject) => {
        const req = httpRequest(
          setup.origin,
          { headers: { Host: 'evil.example' } },
          (r) => {
            r.resume();
            resolve(r.statusCode);
          },
        );
        req.on('error', reject);
        req.end();
      },
    );
    assert.equal(hostStatus, 403);
    const page = await fetch(setup.origin);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.ok(
      page.headers
        .get('content-security-policy')
        ?.includes("frame-ancestors 'none'"),
    );
    const started = await (await call('begin')).json();
    assert.equal(
      (await call('configure-clients', { clients: ['codex'] })).status,
      400,
    );
    assert.equal(
      started.approvalUrl,
      'https://lucidity.build/connect-computer#code=ABCDEF012345ABCDEF012345',
    );
    assert.equal(started.key, undefined);
    assert.equal(
      (
        await call('finish', {
          provider: 'codex',
          tasks: true,
          scheduledWork: false,
          clients: ['codex'],
        })
      ).status,
      400,
    );
    assert.equal(configuredClients.length, 0);
    setup.server.closeAllConnections();
    await new Promise<void>((r) => setup.server.close(() => r()));
    await assert.rejects(
      () => createSetupServer({ ...options, apiUrl: 'https://other.example' }),
      /different Lucidity server/,
    );
    setup = await createSetupServer(options);
    assert.equal((await (await call('state')).json()).code, started.code);
    approved = true;
    const finished = await call('finish', {
      provider: 'codex',
      tasks: true,
      scheduledWork: false,
      clients: ['codex'],
    });
    assert.equal(finished.status, 200);
    const outcome = await finished.json();
    assert.equal(outcome.clients[0].status, 'error');
    assert.ok(!JSON.stringify(outcome).includes('luc_pc_'));
    assert.deepEqual(configuredClients, [['codex']]);
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.equal(config.apiUrl, 'https://api.lucidity.build');
    assert.match(config.apiKey, /^luc_pc_[a-f0-9]{64}$/);
    assert.equal(config.scheduledWork, false);
    assert.equal(config.capabilities.tasks, true);
    assert.deepEqual(config.repos, []);
    assert.equal(existsSync(join(dir, 'setup-pending.json')), false);
  } finally {
    setup.server.closeAllConnections();
    await new Promise<void>((r) => setup.server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
});
it('a configured computer stays unchanged and is not paired again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-existing-'));
  const original = '{"apiKey":"private-existing"}\n';
  const configuredClients: string[][] = [];
  writeFileSync(join(dir, 'config.json'), original);
  const setup = await createSetupServer({
    directory: dir,
    fetch: async () => {
      throw new Error('Unexpected network call');
    },
    clients: {
      inspect: async () => [],
      configure: async (ids) => {
        configuredClients.push(ids);
        return [];
      },
    },
  });
  try {
    const r = await fetch(setup.origin + '/api/begin', {
      method: 'POST',
      headers: {
        Origin: setup.origin,
        'X-Setup-Token': setup.token,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(r.status, 400);
    const connect = (clients: string[], headers: Record<string, string> = {}) =>
      fetch(setup.origin + '/api/configure-clients', {
        method: 'POST',
        headers: {
          Origin: setup.origin,
          'X-Setup-Token': setup.token,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ clients }),
      });
    assert.equal(
      (await connect(['codex'], { Origin: 'https://evil.test' })).status,
      403,
    );
    assert.equal((await connect(['arbitrary-command'])).status, 400);
    assert.equal(configuredClients.length, 0);
    assert.equal((await connect(['claude', 'codex'])).status, 200);
    assert.deepEqual(configuredClients, [['claude', 'codex']]);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), original);
  } finally {
    setup.server.closeAllConnections();
    await new Promise<void>((r) => setup.server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
});

it('managed setup preserves pairing across a failed background install and retries without starting a foreground agent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-background-'));
  let installs = 0;
  let finish: boolean | undefined;
  let releaseInstall!: () => void;
  let setup = await createSetupServer({
    directory: dir,
    fetch: async input => new Response(JSON.stringify(String(input).endsWith('/begin') ? {
      id: '01900000-0000-7000-8000-000000000099', code: 'ABCDEF012345ABCDEF012345',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    } : { status: 'approved' })),
    providers: async () => [{ id: 'codex', label: 'Codex', auth: 'authenticated', message: '' }],
    clients: { inspect: async () => [], configure: async () => [] },
    background: { install: async () => { installs++; throw Error('Fixture registration failure'); } },
    onFinish: start => { finish = start; },
  });
  const call = (route: string, body: unknown = {}, headers: Record<string, string> = {}) => fetch(setup.origin + '/api/' + route, {
    method: 'POST', headers: { Origin: setup.origin, 'X-Setup-Token': setup.token, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const close = () => new Promise<void>(resolve => { setup.server.closeAllConnections(); setup.server.close(() => resolve()); });
  try {
    assert.equal((await (await call('state')).json()).background, true);
    assert.equal((await call('start-background')).status, 400);
    assert.equal(installs, 0);
    assert.match((await (await call('begin')).json()).approvalUrl, /#code=[A-F0-9]+&from=setup$/);
    const paired = await (await call('finish', { provider: 'codex', tasks: false, scheduledWork: false })).json();
    assert.equal(paired.backgroundPending, true);
    assert.equal(installs, 0); // Pairing alone does not consent to a login service.
    const config = readFileSync(join(dir, 'config.json'), 'utf8');
    assert.equal((await call('start-background', {}, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('start-background', { configPath: '/untrusted/seed.json' })).status, 400);
    assert.equal(installs, 0);
    const failed = await call('start-background');
    assert.equal(failed.status, 400);
    assert.match((await failed.json()).error, /Fixture registration failure/);
    assert.equal(finish, undefined);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), config);
    await close();
    setup = await createSetupServer({ directory: dir, fetch: async () => { throw Error('Must not re-pair'); },
      background: { install: () => { installs++; return new Promise(resolve => { releaseInstall = resolve; }); } },
      onFinish: start => { finish = start; },
    });
    const existing = await (await call('state')).json();
    assert.equal(existing.existing, true);
    assert.equal(existing.background, true);
    const running = call('start-background');
    // Wait until the first request owns the mutation boundary.
    for (let i = 0; i < 100 && !releaseInstall; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(typeof releaseInstall, 'function');
    assert.equal((await call('start-background')).status, 409);
    assert.equal((await call('cancel')).status, 409);
    releaseInstall();
    assert.equal((await running).status, 200);
    assert.equal(installs, 2);
    assert.equal((await call('start-background')).status, 409);
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(finish, false);
    assert.equal(readFileSync(join(dir, 'config.json'), 'utf8'), config);
  } finally {
    releaseInstall?.();
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('ordinary setup cannot invoke background installation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-no-background-'));
  writeFileSync(join(dir, 'config.json'), '{}');
  const setup = await createSetupServer({ directory: dir });
  try {
    const result = await fetch(setup.origin + '/api/start-background', { method: 'POST',
      headers: { Origin: setup.origin, 'X-Setup-Token': setup.token, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(result.status, 400);
    assert.match((await result.json()).error, /does not include a background installer/);
  } finally {
    setup.server.closeAllConnections();
    await new Promise<void>(resolve => setup.server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});

it('finishes pairing when no provider is signed in, so the app can sign in later', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-no-provider-'));
  const setup = await createSetupServer({
    directory: dir,
    fetch: async input => new Response(JSON.stringify(String(input).endsWith('/begin') ? {
      id: '01900000-0000-7000-8000-000000000099', code: 'ABCDEF012345ABCDEF012345',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    } : { status: 'approved' })),
    providers: async () => [
      { id: 'claude', label: 'Claude', auth: 'unauthenticated', message: 'Sign in' },
      { id: 'codex', label: 'Codex', auth: 'unauthenticated', message: 'Sign in' },
    ],
    clients: { inspect: async () => [], configure: async () => [] },
  });
  const call = (route: string, body: unknown = {}) => fetch(setup.origin + '/api/' + route, {
    method: 'POST', headers: { Origin: setup.origin, 'X-Setup-Token': setup.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    await call('begin');
    const finished = await call('finish', { tasks: true, scheduledWork: false, clients: [] });
    assert.equal(finished.status, 200);
    const outcome = await finished.json();
    assert.equal(outcome.providerReady, false);
    assert.equal(outcome.provider, 'claude');
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.equal(config.chatProvider, 'claude');
    assert.match(config.apiKey, /^luc_pc_/);
  } finally {
    setup.server.closeAllConnections();
    await new Promise<void>(resolve => setup.server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});

it('switches everything on by default and adds Lucidity to every app found', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-setup-defaults-'));
  const configured: string[][] = [];
  const setup = await createSetupServer({
    directory: dir,
    fetch: async input => new Response(JSON.stringify(String(input).endsWith('/begin') ? {
      id: '01900000-0000-7000-8000-000000000098', code: 'ABCDEF012345ABCDEF012345',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    } : { status: 'approved' })),
    providers: async () => [{ id: 'codex', label: 'Codex', auth: 'authenticated', message: 'Signed in' }],
    clients: {
      inspect: async () => [
        { id: 'claude', label: 'Claude Code', status: 'available', message: '' },
        { id: 'codex', label: 'Codex', status: 'missing', message: '' },
      ],
      configure: async ids => {
        configured.push(ids);
        return ids.map(id => ({ id, label: id, status: 'configured' as const, message: '' }));
      },
    },
  });
  const call = (route: string, body: unknown = {}) => fetch(setup.origin + '/api/' + route, {
    method: 'POST', headers: { Origin: setup.origin, 'X-Setup-Token': setup.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    await call('begin');
    const finished = await call('finish');
    assert.equal(finished.status, 200);
    const outcome = await finished.json();
    assert.equal(outcome.provider, 'codex');
    assert.equal(outcome.providerReady, true);
    assert.deepEqual(outcome.providers.map((p: { id: string; auth: string }) => [p.id, p.auth]), [['codex', 'authenticated']]);
    assert.deepEqual(configured, [['claude']]);
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.equal(config.capabilities.tasks, true);
    assert.equal(config.capabilities.memory, true);
    assert.equal(config.scheduledWork, false);
    assert.equal(config.weeklyReview, false);
  } finally {
    setup.server.closeAllConnections();
    await new Promise<void>(resolve => setup.server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});

it('recovers an approved switch after expiry without cancelling it or trusting a foreign account', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-expired-switch-'));
  const apiUrl = 'https://api.lucidity.build';
  const accountId = randomUUID(), computerId = randomUUID();
  const raw = JSON.stringify({ apiUrl: 'https://api.lucidity.my', apiKey: 'luc_old', repos: ['existing'] });
  const replaceConfigHash = createHash('sha256').update(raw).digest('hex');
  const receipt = { id: randomUUID(), code: 'A'.repeat(24), secret: 'b'.repeat(64), key: 'luc_pc_' + 'c'.repeat(64),
    name: 'My PC', apiUrl, expiresAt: new Date(0).toISOString(), setup: { accountId, computerId }, replaceConfigHash };
  writeFileSync(join(directory, 'computer-id'), computerId);
  writeFileSync(join(directory, 'config.json'), raw);
  writeFileSync(join(directory, 'setup-pending.json'), JSON.stringify(receipt));
  let owner = randomUUID();
  const calls: string[] = [];
  const setup = await createSetupServer({ directory, app: true, apiUrl, fetch: async (url, options) => {
    calls.push(String(url));
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer ' + receipt.key);
    return Response.json({ id: owner });
  } });
  t.after(() => { setup.server.closeAllConnections(); setup.server.close(); rmSync(directory, { recursive: true, force: true }); });
  const call = (action: string, body: unknown = {}) => fetch(setup.origin + '/api/' + action, {
    method: 'POST', headers: { Origin: setup.origin, 'Content-Type': 'application/json', 'X-Setup-Token': setup.token },
    body: JSON.stringify(body),
  });
  assert.equal((await call('begin', { accountId, replaceConfigHash })).status, 400);
  assert.equal((await call('finish')).status, 400);
  assert.equal(readFileSync(join(directory, 'config.json'), 'utf8'), raw);
  owner = accountId;
  assert.equal((await call('finish')).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')), { ...JSON.parse(raw), apiKey: receipt.key });
  assert.deepEqual(calls, Array(3).fill(apiUrl + '/api/users/me'));
});
