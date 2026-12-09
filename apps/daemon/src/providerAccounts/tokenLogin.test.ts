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
  await driver.login('claude', '/unused', patch => { if (patch.output) seen.push(patch.output); }, new AbortController().signal, true,
    { mode: 'token', onInput() {}, saveToken: async value => { saved.push(value); } });
  assert.deepEqual(calls.map(call => call.args), [['setup-token']]);
  assert.deepEqual(saved, [token]);
  assert.ok(seen.length >= 3);
  assert.ok(seen.every(output => !output.includes('xxxxxxxx')), 'no part of the token reaches the view');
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

test('a token sign-in saves through the vault, shows the expiry and can be cleared', async t => {
  const store = fixture(t);
  let expires: number | undefined, resets = 0;
  const vault: TokenVault = { save: async () => { expires = 5_000; }, clear: async () => { expires = undefined; }, expiresAt: () => expires };
  const driver: AccountDriver = {
    check: async () => ({ key: 'me', label: 'me@example.com' }),
    login: async (_p, _d, _u, _s, _c, io) => { assert.equal(io?.mode, 'token'); await io?.saveToken?.(token); },
  };
  const service = new ProviderAccountService(store, driver, async () => { resets++; }, vault); t.after(() => service.dispose());
  await service.command({ action: 'login', provider: 'claude', accountId: 'current', method: 'token' });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(service.view().logins[0]!.state, 'complete');
  assert.equal(service.view().tokenSupported, true);
  assert.equal(service.view().accounts.find(a => a.provider === 'claude' && a.id === 'current')!.tokenExpiresAt, 5_000);
  assert.ok(resets >= 2, 'executors are rebuilt before and after so the new token is used');
  await service.command({ action: 'clearToken' });
  assert.equal(service.view().accounts.find(a => a.provider === 'claude' && a.id === 'current')!.tokenExpiresAt, undefined);
});

test('a token sign-in is refused for other accounts and providers', async t => {
  const store = fixture(t);
  const vault: TokenVault = { save: async () => {}, clear: async () => {}, expiresAt: () => undefined };
  const service = new ProviderAccountService(store, { check: async () => null, login: async () => {} }, async () => {}, vault); t.after(() => service.dispose());
  await assert.rejects(service.command({ action: 'login', provider: 'codex', accountId: 'current', method: 'token' }), /only available for the Claude account/);
  const other = store.add('claude', 'Work');
  await assert.rejects(service.command({ action: 'login', provider: 'claude', accountId: other.id, method: 'token' }), /only available for the Claude account/);
});
