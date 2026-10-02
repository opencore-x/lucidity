import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CodexSessions,
  codexBindingFingerprint,
  type CodexSession,
} from './codexSessions.js';

function session(
  id: string,
  close: () => Promise<void> = async () => {},
): CodexSession {
  return {
    thread: { thread: { id } },
    fingerprint: 'same',
    rpc: {
      events: { async *[Symbol.asyncIterator]() {} },
      request: async <T>() => ({}) as T,
      respond() {},
      setIdle() {},
      close,
    },
  };
}
test('unordered native configuration maps preserve the same binding', () => {
  assert.equal(
    codexBindingFingerprint({
      config: { mcp_servers: { b: { enabled: false }, a: { enabled: false } } },
    }),
    codexBindingFingerprint({
      config: { mcp_servers: { a: { enabled: false }, b: { enabled: false } } },
    }),
  );
  assert.notEqual(
    codexBindingFingerprint({ sandbox: 'read-only' }),
    codexBindingFingerprint({ sandbox: 'workspace-write' }),
  );
});
test('idle retention is bounded and a take waits for an evicted writer to exit', async () => {
  const pool = new CodexSessions(1, 60000);
  let release!: () => void;
  const closed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await pool.keep(session('first', () => closed));
  const replacement = pool.keep(session('second'));
  await new Promise((resolve) => setImmediate(resolve));
  let taken = false;
  const take = pool.take('first').then((value) => {
    taken = true;
    return value;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(taken, false);
  release();
  await replacement;
  assert.equal(await take, undefined);
  assert.equal((await pool.take('second'))?.thread.thread.id, 'second');
  await pool.dispose();
});
test('expired and disposed sessions close without retaining another idle process', async () => {
  const pool = new CodexSessions(2, 5);
  const closed: string[] = [];
  await pool.keep(
    session('expired', async () => {
      closed.push('expired');
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await pool.take('expired'), undefined);
  await pool.dispose();
  await pool.keep(
    session('late', async () => {
      closed.push('late');
    }),
  );
  assert.deepEqual(closed, ['expired', 'late']);
  await assert.rejects(pool.take('late'), /shutting down/);
});
test('a transport lost while idle is released before a deliberate follow-up reconnects', async () => {
  const pool = new CodexSessions();
  let connected = true,
    closed = false;
  const entry = session('idle', async () => {
    closed = true;
  });
  Object.defineProperty(entry.rpc, 'isConnected', { get: () => connected });
  await pool.keep(entry);
  connected = false;
  assert.equal(await pool.take('idle'), undefined);
  assert.equal(closed, true);
  await pool.dispose();
});
