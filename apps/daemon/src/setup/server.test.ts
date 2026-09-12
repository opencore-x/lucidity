import { it } from 'node:test';
import assert from 'node:assert/strict';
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
      'https://lucidity.my/connect-computer#code=ABCDEF012345ABCDEF012345',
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
    assert.equal(config.apiUrl, 'https://api.lucidity.my');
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
