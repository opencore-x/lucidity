import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DesktopAuth, type CredentialEncryption } from './auth.js';

async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-desktop-auth-'));
  const encryptionKey = randomBytes(32);
  const encryption: CredentialEncryption = {
    available: async () => true,
    async encrypt(text) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
      const bytes = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
    },
    async decrypt(bytes) {
      const cipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    },
  };
  const id = randomUUID(), accountId = randomUUID();
  let approved = false, cancelled = false, failCancel = false, begins = 0;
  let hashes: { secretHash: string; keyHash: string };
  const browser: string[] = [];
  let profileResponse: (() => Promise<Response>) | undefined;
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const request: typeof fetch = async (url, options) => {
    const route = new URL(String(url)).pathname;
    const body = options?.body ? JSON.parse(String(options.body)) : {};
    assert.equal(options?.redirect, 'error');
    if (route.endsWith('/begin')) {
      begins++;
      assert.equal(body.desktop, true);
      hashes = body;
      assert.equal(body.key, undefined);
      assert.equal(body.secret, undefined);
      return Response.json({ id, code: 'A'.repeat(24), expiresAt: new Date(Date.now() + 60_000).toISOString() });
    }
    if (route.endsWith('/poll') || route.endsWith('/cancel')) {
      assert.equal(body.id, id);
      assert.equal(hash(body.secret), hashes.secretHash);
      if (route.endsWith('/cancel')) {
        if (failCancel) return Response.json({ error: 'Server unavailable' }, { status: 503 });
        cancelled = true;
        return Response.json({ ok: true });
      }
      return Response.json({ status: approved ? 'approved' : 'pending' });
    }
    if (route.endsWith('/disconnect')) {
      assert.equal(hash(new Headers(options?.headers).get('Authorization')!.slice(7)), hashes.keyHash);
      cancelled = true;
      return new Response(null, { status: 204 });
    }
    assert.equal(route, '/api/users/me');
    assert.equal(hash(new Headers(options?.headers).get('Authorization')!.slice(7)), hashes.keyHash);
    if (profileResponse) return profileResponse();
    return Response.json({ id: accountId, name: 'Fixture', email: 'fixture@example.com' });
  };
  const clients: DesktopAuth[] = [];
  let approvals = 0;
  const make = (crypto = encryption, apiUrl = 'https://api.example.com') => {
    const auth = new DesktopAuth({ directory, apiUrl, webUrl: 'https://example.com',
      name: 'Lucidity Build on fixture', encryption: crypto, openBrowser: async (url) => { browser.push(url); },
      changed() {}, approved() { approvals++; }, fetch: request, pollMs: 60_000 });
    clients.push(auth); return auth;
  };
  return { directory, browser, make, encryption, accountId,
    profile: (response: () => Promise<Response>) => { profileResponse = response; },
    approve: () => { approved = true; }, failCancel: (fail: boolean) => { failCancel = fail; },
    begins: () => begins, approvals: () => approvals, cancelled: () => cancelled,
    close: async () => { for (const auth of clients) auth.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

test('browser approval survives restart, encrypts credentials, and revokes on sign out', async () => {
  const f = await fixture();
  try {
    const auth = f.make(); await auth.load();
    await Promise.all([auth.begin(), auth.begin()]);
    assert.equal(f.begins(), 1);
    assert.equal(auth.view.status, 'waiting');
    assert.equal(auth.credential, undefined);
    assert.equal(new URL(f.browser[0]!).hash, `#code=${'A'.repeat(24)}&from=desktop`);
    assert.equal(new URL(f.browser[0]!).search, '');
    auth.close();
    const resumed = f.make(); await resumed.load();
    assert.equal(resumed.deviceId, auth.deviceId);
    await resumed.checkApproval();
    assert.equal(f.approvals(), 0);
    f.approve(); await resumed.checkApproval();
    assert.equal(resumed.view.account?.id, f.accountId);
    assert.equal(f.approvals(), 1);
    assert.ok(resumed.credential?.startsWith('luc_pc_'));
    const disk = await readFile(path.join(f.directory, 'desktop-account.enc'));
    assert.equal(disk.includes(resumed.credential!), false);
    assert.equal(JSON.stringify(resumed.view).includes(resumed.credential!), false);
    const reopened = f.make(); await reopened.load();
    assert.equal(reopened.credential, resumed.credential);
    await reopened.signOut();
    assert.equal(f.cancelled(), true);
    assert.equal(reopened.view.status, 'signed-out');
    await assert.rejects(readFile(path.join(f.directory, 'desktop-account.enc')), { code: 'ENOENT' });
  } finally { await f.close(); }
});

test('a sign-in saved under the old hosted API name moves to the new one', async () => {
  const f = await fixture();
  try {
    const old = f.make(undefined, 'https://api.lucidity.my'); await old.load();
    await old.begin(); f.approve(); await old.checkApproval();
    const credential = old.credential;
    assert.ok(credential);
    old.close();
    const upgraded = f.make(undefined, 'https://api.lucidity.build'); await upgraded.load();
    assert.equal(upgraded.view.status, 'signed-in');
    assert.equal(upgraded.credential, credential);
    const saved = JSON.parse(await f.encryption.decrypt(await readFile(path.join(f.directory, 'desktop-account.enc'))));
    assert.equal(saved.apiUrl, 'https://api.lucidity.build');
    upgraded.close();
    await assert.rejects(f.make(undefined, 'https://api.example.com').load(), /saved sign-in/);
  } finally { await f.close(); }
});

test('closing during encryption leaves the saved credential migration uncommitted', async () => {
  const f = await fixture();
  let entered!: () => void, release!: () => void;
  const encrypting = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    const old = f.make(undefined, 'https://api.lucidity.my'); await old.load();
    await old.begin(); f.approve(); await old.checkApproval(); old.close();
    const file = path.join(f.directory, 'desktop-account.enc');
    const original = await readFile(file);
    const upgraded = f.make({ ...f.encryption, async encrypt(text) {
      entered(); await held; return f.encryption.encrypt(text);
    } }, 'https://api.lucidity.build');
    const loading = upgraded.load();
    await Promise.race([encrypting, loading.then(() => assert.fail('Load settled before encryption'))]);
    upgraded.close();
    release(); await loading;
    assert.deepEqual(await readFile(file), original);
    assert.equal(upgraded.view.status, 'signed-out');
  } finally { release(); await f.close(); }
});

test('existing sign-ins refresh and cache profile photos without losing offline access', async () => {
  const f = await fixture();
  try {
    const auth = f.make(); await auth.load(); await auth.begin(); f.approve(); await auth.checkApproval();
    const account = { id: f.accountId, name: 'Fixture', email: 'fixture@example.com', avatarUrl: 'https://img.clerk.com/photo' };
    f.profile(async () => Response.json(account));
    const reopened = f.make(); await reopened.load();
    await reopened.refreshAccount();
    assert.equal(reopened.view.account?.avatarUrl, account.avatarUrl);
    f.profile(async () => { throw Error('Offline'); });
    const offline = f.make(); await offline.load();
    await offline.refreshAccount();
    assert.equal(offline.view.status, 'signed-in');
    assert.equal(offline.view.account?.avatarUrl, account.avatarUrl);
    assert.equal(offline.view.error, undefined);
    f.profile(async () => Response.json({ ...account, id: randomUUID(), name: 'Other' }));
    await offline.refreshAccount();
    assert.equal(offline.view.account?.name, 'Fixture');
    f.profile(async () => Response.json({ ...account, avatarUrl: null }));
    await offline.refreshAccount();
    assert.equal(offline.view.account?.avatarUrl, null);
  } finally { await f.close(); }
});

test('a delayed profile refresh cannot restore an account after sign out', async () => {
  const f = await fixture();
  let release!: (value: Response) => void;
  try {
    const auth = f.make(); await auth.load(); await auth.begin(); f.approve(); await auth.checkApproval();
    f.profile(() => new Promise(resolve => { release = resolve; }));
    const refresh = auth.refreshAccount();
    await auth.signOut();
    release(Response.json({ id: f.accountId, name: 'Late', email: 'fixture@example.com', avatarUrl: 'https://img.clerk.com/photo' }));
    await refresh;
    assert.equal(auth.view.status, 'signed-out');
    assert.equal(auth.view.account, undefined);
    await assert.rejects(readFile(path.join(f.directory, 'desktop-account.enc')), { code: 'ENOENT' });
  } finally { await f.close(); }
});

test('failed revocation keeps the encrypted proof and reports that sign out failed', async () => {
  const f = await fixture();
  try {
    const auth = f.make(); await auth.load(); await auth.begin(); f.approve(); await auth.checkApproval();
    const key = auth.credential;
    f.failCancel(true);
    await assert.rejects(auth.signOut(), /Server unavailable/);
    assert.equal(auth.credential, key);
    assert.match(auth.view.error!, /Server unavailable/);
    f.failCancel(false); await auth.signOut();
    assert.equal(auth.credential, undefined);
  } finally { await f.close(); }
});

test('unreadable saved credentials are preserved and cannot be overwritten by a new sign in', async () => {
  const f = await fixture();
  try {
    const file = path.join(f.directory, 'desktop-account.enc');
    await writeFile(file, 'unreadable-saved-data');
    const auth = f.make();
    await assert.rejects(auth.load(), /preserved/);
    await assert.rejects(auth.begin(), /preserved/);
    await assert.rejects(auth.signOut(), /preserved/);
    assert.equal(await readFile(file, 'utf8'), 'unreadable-saved-data');
    assert.equal(f.begins(), 0);
  } finally { await f.close(); }
});

test('sign out waits for an in-flight encrypted write and prevents late sign in', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let writes = 0, started!: () => void;
  const writing = new Promise<void>((resolve) => { started = resolve; });
  try {
    const auth = f.make({ ...f.encryption, async encrypt(text) {
      if (++writes === 2) { started(); await gate; }
      return f.encryption.encrypt(text);
    } });
    await auth.load(); await auth.begin(); f.approve();
    const approval = auth.checkApproval(); await writing;
    const signOut = auth.signOut();
    await new Promise((resolve) => setImmediate(resolve));
    release(); await Promise.all([approval, signOut]);
    assert.equal(auth.view.status, 'signed-out');
    assert.equal(auth.credential, undefined);
    await assert.rejects(readFile(path.join(f.directory, 'desktop-account.enc')), { code: 'ENOENT' });
  } finally { release(); await f.close(); }
});


test('confirmed remote revocation clears only the matching saved sign-in', async () => {
  const f = await fixture();
  try {
    const auth = f.make();
    await auth.load(); await auth.begin(); f.approve(); await auth.checkApproval();
    const key = auth.credential!;
    await auth.forgetRevoked('another-account-key');
    assert.equal(auth.credential, key);
    await auth.forgetRevoked(key);
    assert.equal(auth.credential, undefined);
    await assert.rejects(readFile(path.join(f.directory, 'desktop-account.enc')), { code: 'ENOENT' });
  } finally { await f.close(); }
});

test('desktop sign-in never requests a daemon pairing before choosing a computer', async () => {
  const f = await fixture();
  try {
    const auth = f.make(); await auth.load(); await auth.begin();
    assert.equal(new URL(f.browser[0]!).hash, `#code=${'A'.repeat(24)}&from=desktop`);
  } finally { await f.close(); }
});
