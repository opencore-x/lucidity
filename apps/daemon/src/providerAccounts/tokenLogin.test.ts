import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IPty } from 'node-pty';
import { ProviderAccountStore } from './store.js';
import { ProviderAccountService, nativeAccountDriver, type AccountDriver, type TokenVault } from './service.js';

const token = `sk-ant-oat01-${'x'.repeat(90)}`;

function fakePty(script: (emit: (text: string) => void, exit: (code: number) => void) => void) {
  const calls: { args: string[] }[] = [];
  const spawn = ((_file: string, args: string[]) => {
    calls.push({ args });
    let data: (text: string) => void = () => {}, exit: (event: { exitCode: number }) => void = () => {};
    const pty = {
      onData: (fn: (text: string) => void) => { data = fn; return { dispose() {} }; },
      onExit: (fn: (event: { exitCode: number }) => void) => { exit = fn; return { dispose() {} }; },
      write: () => {}, kill: () => exit({ exitCode: 1 }),
    } as unknown as IPty;
    setImmediate(() => script(text => data(text), code => exit({ exitCode: code })));
    return pty;
  }) as never;
  return { spawn, calls };
}

test('setup-token runs in a pty, keeps the token out of the view and hands it to the vault', async () => {
  const seen: string[] = [], saved: string[] = [];
  const { spawn, calls } = fakePty((emit, exit) => {
    emit('Opening browser…\r\n'); emit(`Your OAuth token:\r\n${token.slice(0, 40)}`); emit(`${token.slice(40)}\r\n`); exit(0);
  });
  const driver = nativeAccountDriver(undefined, spawn);
  await driver.login('claude', '/unused', patch => { seen.push(JSON.stringify(patch)); }, new AbortController().signal, true,
    { mode: 'token', onInput() {}, saveToken: async value => { saved.push(value); } });
  assert.deepEqual(calls.map(call => call.args), [['setup-token']]);
  assert.deepEqual(saved, [token]);
  assert.match(seen[0]!, /Finish Claude sign-in/);
  assert.deepEqual(seen.slice(1), ['{}', '{}', '{}'], 'no terminal transcript or partial token reaches the view');
});

test('setup-token fails when no token was printed', async () => {
  const { spawn } = fakePty((emit, exit) => { emit('Sign-in cancelled\r\n'); exit(1); });
  await assert.rejects(nativeAccountDriver(undefined, spawn).login('claude', '/unused', () => {}, new AbortController().signal, true,
    { mode: 'token', onInput() {}, saveToken: async () => { throw new Error('must not save'); } }), /did not return a token/);
});

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'token-login-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  return new ProviderAccountStore(join(root, 'accounts'), {});
}

function memoryVault(): TokenVault & { held: Map<string, { token: string; pasted: boolean }> } {
  const held = new Map<string, { token: string; pasted: boolean }>();
  return { held, save: async (id, value, pasted = false) => { held.set(id, { token: value, pasted }); }, clear: async id => { held.delete(id); },
    get: id => held.get(id)?.token,
    info: id => { const entry = held.get(id); return entry ? { savedAt: 1_000, ...(entry.pasted ? {} : { expiresAt: 5_000 }) } : undefined; } };
}
const view = (service: ProviderAccountService, id: string) => service.view().accounts.find(a => a.provider === 'claude' && a.id === id)!;

test('a token sign-in saves through the vault, shows the expiry and can be cleared', async t => {
  const store = fixture(t);
  let resets = 0;
  const vault = memoryVault();
  const driver: AccountDriver = {
    check: async () => ({ key: 'me', label: 'me@example.com' }),
    login: async (_p, _d, _u, _s, _c, io) => { assert.equal(io?.mode, 'token'); await io?.saveToken?.(token); },
  };
  const service = new ProviderAccountService(store, driver, async () => { resets++; }, vault); t.after(() => service.dispose());
  await service.command({ action: 'login', provider: 'claude', accountId: 'current', method: 'token' });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(service.view().logins[0]!.state, 'complete');
  assert.equal(service.view().tokenSupported, true);
  assert.equal(view(service, 'current').tokenExpiresAt, 5_000);
  assert.ok(resets >= 2, 'executors are rebuilt before and after so the new token is used');
  await service.command({ action: 'clearToken' });
  assert.equal(view(service, 'current').tokenExpiresAt, undefined);
});

test('another Claude account can have its own one-year token, and removing the account removes it', async t => {
  const store = fixture(t);
  const vault = memoryVault();
  const seen: (string | undefined)[] = [];
  const driver: AccountDriver = {
    check: async (_p, _d, _c, held) => { seen.push(held); return { key: 'work', label: 'work@example.com' }; },
    login: async (_p, _d, _u, _s, _c, io) => { await io?.saveToken?.(token); },
  };
  const service = new ProviderAccountService(store, driver, async () => {}, vault); t.after(() => service.dispose());
  const work = store.add('claude', 'Work');
  await service.command({ action: 'login', provider: 'claude', accountId: work.id, method: 'token' });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(view(service, work.id).tokenExpiresAt, 5_000);
  assert.equal(view(service, 'current').tokenExpiresAt, undefined);
  assert.equal(seen.at(-1), token, 'the account is checked with its own token');
  await service.command({ action: 'remove', provider: 'claude', accountId: work.id });
  assert.equal(vault.get(work.id), undefined);
});

test('a pasted token is checked first, kept with no invented expiry and never echoed on failure', async t => {
  const store = fixture(t);
  const vault = memoryVault();
  let accept = false;
  const driver: AccountDriver = { check: async (_p, _d, _c, held) => accept && held === token ? { key: 'me', label: 'me@example.com' } : null, login: async () => {} };
  const service = new ProviderAccountService(store, driver, async () => {}, vault); t.after(() => service.dispose());
  await assert.rejects(service.command({ action: 'saveToken', accountId: 'current', token: 'not-a-token-at-all-really' }), /sk-ant-/);
  await assert.rejects(service.command({ action: 'saveToken', accountId: 'current', token }), error => error instanceof Error && /rejected that token/.test(error.message) && !error.message.includes(token));
  assert.equal(vault.get('current'), undefined);
  accept = true;
  await service.command({ action: 'saveToken', accountId: 'current', token });
  assert.equal(vault.get('current'), token);
  assert.equal(view(service, 'current').tokenExpiresAt, undefined);
  assert.equal(view(service, 'current').tokenSavedAt, 1_000);
});

test('a token sign-in is refused for Codex', async t => {
  const store = fixture(t);
  const service = new ProviderAccountService(store, { check: async () => null, login: async () => {} }, async () => {}, memoryVault()); t.after(() => service.dispose());
  await assert.rejects(service.command({ action: 'login', provider: 'codex', accountId: 'current', method: 'token' }), /only available for Claude/);
});

test('a token that cannot be checked is reported as unreachable, not rejected', async t => {
  const store = fixture(t);
  const vault = memoryVault();
  const driver: AccountDriver = { check: async () => { throw new Error('offline'); }, login: async () => {} };
  const service = new ProviderAccountService(store, driver, async () => {}, vault); t.after(() => service.dispose());
  await assert.rejects(service.command({ action: 'saveToken', accountId: 'current', token }), /Could not reach Claude/);
  assert.equal(vault.get('current'), undefined);
});
