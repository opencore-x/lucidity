import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QuickCaptureRegistration,
  type CaptureCredential,
  type CaptureAccount,
} from './registration';

const account = (id: string): CaptureAccount => ({
  userId: id,
  sessionId: `session-${id}`,
  apiURL: 'https://api.example.test',
  getToken: async () => 'session-token',
});
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  let credential: CaptureCredential | null = null;
  let serial = 0;
  const calls: {
    credential: CaptureCredential;
    pending: ReturnType<typeof deferred<{ id: string; expiresAt: number }>>;
  }[] = [];
  const revoked: string[] = [];
  const deps: ConstructorParameters<typeof QuickCaptureRegistration>[0] = {
    native: {
      prepareAccount(userId, sessionId, apiURL) {
        if (
          !credential ||
          credential.userId !== userId ||
          credential.sessionId !== sessionId ||
          credential.apiURL !== apiURL
        ) {
          credential = {
            userId,
            sessionId,
            apiURL,
            id: `credential-${++serial}`,
            token: 'test-only',
            expiresAt: 0,
          };
        }
        return credential;
      },
      activateCredential(id, expiresAt) {
        if (credential?.id !== id) return false;
        credential = { ...credential, expiresAt };
        return true;
      },
      clearAccount() {
        const old = credential;
        credential = null;
        return old;
      },
    },
    register(credential) {
      const pending = deferred<{ id: string; expiresAt: number }>();
      calls.push({ credential, pending });
      return pending.promise;
    },
    async revoke(c) {
      revoked.push(c.id);
    },
  };
  const registration = new QuickCaptureRegistration(deps);
  const complete = (i: number) =>
    calls[i]!.pending.resolve({
      id: calls[i]!.credential.id,
      expiresAt: Date.now() + 7 * 86400_000,
    });
  return { registration, deps, calls, revoked, current: () => credential, complete };
}

test('sign-in provisions in the background and a valid credential avoids more requests', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  assert.equal(f.current()?.expiresAt, 0);
  assert.equal(f.calls.length, 1);
  f.complete(0);
  await flush();
  assert.ok(f.current()!.expiresAt > Date.now());
  await f.registration.refresh();
  f.registration.setAccount(account('alice'));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.revoked, []);
  f.registration.suspend();
});

test('sign-out clears synchronously and a delayed response cannot restore access', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  f.registration.disable();
  assert.equal(f.current(), null);
  f.complete(0);
  await flush();
  assert.equal(f.current(), null);
  assert.equal(f.revoked.length, 1);
  await f.registration.refresh();
  assert.equal(f.calls.length, 1);
});

test('account and API switches invalidate old credentials before their request finishes', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  f.registration.setAccount(account('bob'));
  assert.equal(f.current()?.userId, 'bob');
  f.complete(0);
  await flush();
  assert.equal(f.current()?.expiresAt, 0);
  f.complete(1);
  await flush();
  f.registration.setAccount({ ...account('bob'), apiURL: 'https://other.example.test' });
  assert.equal(f.current()?.apiURL, 'https://other.example.test');
  assert.equal(f.current()?.expiresAt, 0);
  f.complete(2);
  await flush();
  f.registration.suspend();
});

test('remount resumes a cancelled registration without clearing the signed-in account', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  const id = f.current()!.id;
  f.registration.suspend();
  f.registration.setAccount(account('alice'));
  assert.equal(f.calls.length, 2);
  assert.equal(f.current()?.id, id);
  f.complete(1);
  f.complete(0);
  await flush();
  assert.ok(f.current()!.expiresAt > Date.now());
  assert.deepEqual(f.revoked, []);
  f.registration.suspend();
});

test('an invalid server acknowledgment never enables the action', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  f.calls[0]!.pending.resolve({ id: 'another-device', expiresAt: Date.now() + 86400_000 });
  await flush();
  assert.equal(f.current()?.expiresAt, 0);
  f.registration.suspend();
});

test('cold launch retains a registered native credential without a new request', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  f.complete(0);
  await flush();
  const credential = f.current();
  f.registration.suspend();
  const restarted = new QuickCaptureRegistration(f.deps);
  restarted.setAccount(account('alice'));
  assert.deepEqual(f.current(), credential);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.revoked, []);
  restarted.suspend();
});

test('Watch reconnect revokes its old credential and ignores a late registration reply', async () => {
  const f = fixture();
  f.registration.setAccount(account('alice'));
  const oldId = f.current()!.id;
  f.registration.reconnect();
  assert.deepEqual(f.revoked, [oldId]);
  assert.notEqual(f.current()!.id, oldId);
  f.complete(0);
  await flush();
  assert.equal(f.current()!.expiresAt, 0);
  f.complete(1);
  await flush();
  assert.ok(f.current()!.expiresAt > Date.now());
  f.registration.suspend();
});
