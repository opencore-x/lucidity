import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { HOSTED_API_URL, HOST_READ_CONTROL_PATH, SAME_HOST_OFFLINE_READ_MS, type HostReadEvidence } from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { configView, loadConfig } from '../config.js';
import { DaemonLease } from '../daemonLease.js';
import { TurnLogStore } from '../turnLog.js';
import { startDaemonHostReads } from './lifecycle.js';

const macOnly = { skip: process.platform !== 'darwin' };
const id = '01900000-0000-7000-8000-000000000001';
const token = 'a'.repeat(64);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const installed = { apiKey: 'luc_pc_' + 'b'.repeat(64), apiUrl: HOSTED_API_URL,
  computerId: '7dff3a60-a29c-40b9-8c50-6415ca027660', protocol: 1, version: '0.18.0', installationProof: 'c'.repeat(64) };
const evidence: HostReadEvidence = {
  accountId: randomUUID(), deviceId: 'fixture-desktop', computerId: installed.computerId,
  protocol: installed.protocol, version: installed.version, host: hash(installed.apiKey),
  hostProof: hash(installed.installationProof), desktop: 'd'.repeat(64), desktopProof: 'e'.repeat(64),
  pairedAt: new Date(0).toISOString(), issuedAt: 100, expiresAt: 25_000, release: 'fixture',
  tokenDigest: hash(token), id: randomUUID(),
};
const history = { repoId: 'fixture', revision: '4' };

function read(socketPath: string, path: '/verify' | '/read', body?: unknown, bearer = token) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({ socketPath, path, method: 'POST', agent: false, timeout: 2000,
      headers: { Authorization: `Bearer ${bearer}` } }, response => {
      let text = '';
      response.setEncoding('utf8').on('data', part => { text += part; });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode!, body: text ? JSON.parse(text) : undefined }));
    });
    req.on('timeout', () => req.destroy(Error('Fixture read timed out.')));
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function fixture(t: TestContext) {
  const root = await mkdtemp('/private/tmp/luci-read.');
  const directory = join(root, 'offline-reads');
  const configFile = join(root, 'config.json');
  const repo = { id: history.repoId, path: join(root, 'repo') };
  await mkdir(join(repo.path, '.git'), { recursive: true });
  const writeConfig = (machineName: string, apiKey = installed.apiKey) => writeFile(configFile, JSON.stringify({
    apiKey, apiUrl: installed.apiUrl, machineName, repos: [repo], vaultPath: root, allowInPlace: true,
  }), { mode: 0o600 });
  await writeFile(join(root, 'computer-id'), installed.computerId, { mode: 0o600 });
  await writeFile(join(root, COMPUTER_INSTALLATION_PROOF_FILE), installed.installationProof, { mode: 0o600 });
  await writeConfig('First boot');
  let calls = 0, clock = 100;
  let allowNetwork = false;
  let respond = async (_signal?: AbortSignal | null): Promise<Response> => Response.json(evidence);
  let beforeReply: (() => Promise<void>) | undefined;
  const openBoots = new Set<() => Promise<void>>();
  t.after(async () => {
    await Promise.all([...openBoots].map(close => close()));
    await rm(root, { force: true, recursive: true });
  });
  async function boot(options: { enabled?: boolean; version?: string } = {}) {
    const lease = new DaemonLease(root);
    const logs = new TurnLogStore({ dir: join(root, 'turns') });
    const config = loadConfig(configFile);
    const registry = new WorkspaceRegistry(logs.runtime, () => [repo], join(root, 'worktrees'));
    const checkout = (await registry.readScopedHistory(history)).checkout!;
    logs.runtime.set('checkout-conversations', checkout.conversationId, { revision: history.revision });
    const controller = new AbortController();
    const errors: unknown[] = [];
    let service: Awaited<ReturnType<typeof startDaemonHostReads>>;
    const close = async () => {
      if (!openBoots.delete(close)) return;
      controller.abort();
      try { await service?.close(); }
      finally { logs.close(); lease.close(); }
      assert.deepEqual(errors, []);
    };
    openBoots.add(close);
    service = await startDaemonHostReads({
      enabled: options.enabled ?? true, installed: { ...installed, version: options.version ?? installed.version },
      root, signal: controller.signal, now: () => clock,
      onError: error => errors.push(error),
      sources: { config: () => configView(config), async history(scope) {
        const snapshot = await registry.readScopedHistory(scope);
        await beforeReply?.();
        return snapshot;
      }, conversations: {
        list: () => registry.offlineConversations(true),
        find: target => registry.offlineConversation(target, true),
      } },
      fetch: async (url, init) => {
        calls++;
        assert.ok(allowNetwork, 'offline boot must not attempt hosted enrollment');
        assert.equal(String(url), HOSTED_API_URL + HOST_READ_CONTROL_PATH);
        assert.deepEqual(init?.headers, { Authorization: `Bearer ${installed.apiKey}` });
        return respond(init?.signal);
      },
    });
    return { service, close, controller, seed(text: string) {
      const turn = randomUUID().replace(/^.{14}/, '01900000-0000-7');
      logs.runtime.accept({ id: turn, kind: 'code', senderKind: 'human', mode: 'in-place', repoId: repo.id, prompt: 'Fixture prompt' });
      logs.runtime.append(turn, { type: 'done', text });
    }, socket: await discoverHostReadSocket(directory) };
  }
  return { root, directory, configFile, boot, writeConfig, calls: () => calls,
    online(value: boolean) { allowNetwork = value; },
    clock(value: number) { clock = value; },
    respondWith(reply: typeof respond) { respond = reply; },
    holdRead(hold: typeof beforeReply) { beforeReply = hold; },
  };
}

async function waitFor<T>(check: () => Promise<T | undefined>): Promise<T> {
  const deadline = performance.now() + 2500;
  while (performance.now() < deadline) {
    const value = await check();
    if (value !== undefined) return value;
    await delay(10);
  }
  throw Error('Fixture did not observe the expected lifecycle change.');
}

const settings = { id, kind: 'getConfig' };
const conversation = { id, kind: 'workspaces', command: { action: 'history', checkout: true, ...history } };

test('disabled startup publishes no endpoint, starts no poll and respects the daemon lease', macOnly, async t => {
  const f = await fixture(t);
  const boot = await f.boot({ enabled: false });
  assert.equal(boot.service, undefined);
  await assert.rejects(stat(f.directory), { code: 'ENOENT' });
  assert.equal(f.calls(), 0);
  await assert.rejects(f.boot(), /already running/);
});

test('verified online enrollment survives an offline restart and reads fresh Settings and SQLite history', macOnly, async t => {
  const f = await fixture(t);
  const boot = await f.boot();
  assert.ok(boot.socket && boot.service);
  const firstSocket = boot.socket;
  assert.equal((await read(firstSocket, '/verify')).status, 403);
  f.online(true);
  for (let index = 0; index < 8; index++) boot.service.setRelayAvailable(true);
  const verified = await waitFor(async () => {
    const reply = await read(firstSocket, '/verify');
    if (reply.status === 200) return reply.body;
  });
  assert.equal(f.calls(), 1);
  assert.deepEqual(verified, { peer: { accountId: evidence.accountId, deviceId: evidence.deviceId,
    computerId: evidence.computerId, protocol: evidence.protocol }, expiresAt: evidence.issuedAt + SAME_HOST_OFFLINE_READ_MS });
  assert.equal((await read(firstSocket, '/verify', undefined, 'f'.repeat(64))).status, 403);
  assert.equal((await read(firstSocket, '/read', settings)).body.config.machineName, 'First boot');
  boot.seed('First saved reply');
  await boot.close();
  assert.equal(getEventListeners(boot.controller.signal, 'abort').length, 0);
  await assert.rejects(stat(firstSocket), { code: 'ENOENT' });
  await assert.rejects(stat(join(f.directory, 'socket')), { code: 'ENOENT' });

  await f.writeConfig('Second boot');
  f.online(false);
  const coldStart = performance.now();
  const restart = await f.boot();
  const startupMs = performance.now() - coldStart;
  assert.ok(restart.socket && restart.socket !== firstSocket);
  restart.seed('Fresh saved reply');
  const readsStarted = performance.now();
  const [config, saved] = await Promise.all([
    read(restart.socket, '/read', settings), read(restart.socket, '/read', conversation),
  ]);
  t.diagnostic(JSON.stringify({ startupMs, readPairMs: performance.now() - readsStarted }));
  assert.equal(config.status, 200);
  assert.equal(config.body.config.machineName, 'Second boot');
  assert.equal(config.body.config.apiKey, undefined);
  assert.equal(saved.status, 200);
  assert.match(JSON.stringify(saved.body), /Fresh saved reply/);
  assert.equal(f.calls(), 1, 'offline restart never refreshed enrollment');
  assert.equal((await read(restart.socket, '/read', { id, kind: 'setConfig' })).status, 403);
  assert.equal((await read(restart.socket, '/read', { ...conversation, command: { ...conversation.command, revision: 'old' } })).status, 403);
  f.clock(evidence.issuedAt + SAME_HOST_OFFLINE_READ_MS - 1);
  assert.equal((await read(restart.socket, '/read', settings)).status, 200);
  f.clock(evidence.issuedAt + SAME_HOST_OFFLINE_READ_MS);
  assert.equal((await read(restart.socket, '/verify')).status, 403);
});

test('sign-out closes an active endpoint and discards a held enrollment and read', macOnly, async t => {
  const f = await fixture(t);
  f.online(true);
  const enrolled = await f.boot();
  enrolled.service!.setRelayAvailable(true);
  await waitFor(async () => (await read(enrolled.socket!, '/verify')).status === 200 || undefined);
  await enrolled.close();

  let releasePoll!: (response: Response) => void;
  f.respondWith(() => new Promise(resolve => { releasePoll = resolve; }));
  const boot = await f.boot();
  boot.service!.setRelayAvailable(true);
  let releaseRead!: () => void;
  try {
    await waitFor(async () => releasePoll);
    f.holdRead(() => new Promise<void>(resolve => { releaseRead = resolve; }));
    const inflight = read(boot.socket!, '/read', conversation).then(result => result.status, () => 'closed');
    await waitFor(async () => releaseRead);
    // Replacing the private config is how the lifecycle learns the local identity was lost.
    await f.writeConfig('Signed out', 'luc_pc_' + 'f'.repeat(64));
    releaseRead();
    assert.notEqual(await inflight, 200);
  } finally {
    releaseRead?.();
    releasePoll?.(Response.json(evidence));
  }
  await waitFor(async () => !(await discoverHostReadSocket(f.directory)) || undefined);
  await boot.close();
  await f.writeConfig('Original installation');
  const restored = await f.boot();
  assert.equal((await read(restored.socket!, '/verify')).status, 403);
});

test('shutdown aborts a pending poll and a late response cannot enroll the next boot', macOnly, async t => {
  const f = await fixture(t);
  f.online(true);
  let pending: { signal: AbortSignal; finish(response: Response): void } | undefined;
  f.respondWith(signal => new Promise(resolve => { pending = { signal: signal!, finish: resolve }; }));
  const boot = await f.boot();
  boot.service!.setRelayAvailable(true);
  const attempt = await waitFor(async () => pending);
  const closing = boot.close();
  try { assert.equal(attempt.signal.aborted, true); }
  finally { attempt.finish(Response.json(evidence)); }
  await closing;
  assert.equal(getEventListeners(boot.controller.signal, 'abort').length, 0);
  await assert.rejects(stat(boot.socket!), { code: 'ENOENT' });
  f.online(false);
  const restarted = await f.boot();
  assert.equal((await read(restarted.socket!, '/verify')).status, 403);
  assert.equal(f.calls(), 1);
});

test('shutdown retires a grant when an identity file changes before the watcher can run', macOnly, async t => {
  const identities = [
    ['config.json', (before: Buffer) => JSON.stringify({
      ...JSON.parse(before.toString('utf8')), apiKey: 'luc_pc_' + 'f'.repeat(64),
    })],
    [COMPUTER_INSTALLATION_PROOF_FILE, () => 'f'.repeat(64)],
    ['computer-id', () => randomUUID()],
  ] as const;
  for (const [file, replace] of identities) {
    for (const event of ['replacement', 'loss'] as const) {
      await t.test(`${file} ${event}`, async sub => {
        const f = await fixture(sub);
        f.online(true);
        const boot = await f.boot();
        boot.service!.setRelayAvailable(true);
        await waitFor(async () => (await read(boot.socket!, '/verify')).status === 200 || undefined);
        const path = join(f.root, file);
        const original = readFileSync(path);
        // Mutate and abort in the same turn so the file watcher cannot win.
        if (event === 'replacement') writeFileSync(path, replace(original));
        else unlinkSync(path);
        await boot.close();
        writeFileSync(path, original, { mode: 0o600 });
        f.online(false);
        const restarted = await f.boot();
        assert.equal((await read(restarted.socket!, '/verify')).status, 403);
        assert.equal(f.calls(), 1);
      });
    }
  }
});

test('shutdown checks the saved identity again after a cancelled enrollment settles', macOnly, async t => {
  const f = await fixture(t);
  f.online(true);
  const first = await f.boot();
  first.service!.setRelayAvailable(true);
  await waitFor(async () => (await read(first.socket!, '/verify')).status === 200 || undefined);
  await first.close();

  let pending: { signal: AbortSignal; finish(response: Response): void } | undefined;
  f.respondWith(signal => new Promise(resolve => { pending = { signal: signal!, finish: resolve }; }));
  const boot = await f.boot();
  boot.service!.setRelayAvailable(true);
  const attempt = await waitFor(async () => pending);
  const closing = boot.close();
  try {
    assert.equal(attempt.signal.aborted, true);
    await f.writeConfig('Signed out while stopping', 'luc_pc_' + 'f'.repeat(64));
  } finally { attempt.finish(Response.json(evidence)); }
  await closing;

  await f.writeConfig('Original installation');
  f.online(false);
  const restarted = await f.boot();
  assert.equal((await read(restarted.socket!, '/verify')).status, 403);
  assert.equal(f.calls(), 2);
});

test('observed update retires the older grant even after rolling back the runtime', macOnly, async t => {
  const f = await fixture(t);
  f.online(true);
  const first = await f.boot();
  first.service!.setRelayAvailable(true);
  await waitFor(async () => (await read(first.socket!, '/verify')).status === 200 || undefined);
  await first.close();
  f.online(false);
  const upgraded = await f.boot({ version: '0.18.1' });
  assert.equal((await read(upgraded.socket!, '/verify')).status, 403);
  await upgraded.close();
  const rolledBack = await f.boot();
  assert.equal((await read(rolledBack.socket!, '/verify')).status, 403);
  assert.equal(f.calls(), 1);
  await chmod(f.configFile, 0o644);
  assert.equal((await read(rolledBack.socket!, '/verify')).status, 403);
});
