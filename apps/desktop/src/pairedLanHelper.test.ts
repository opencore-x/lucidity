import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { pairedLanHelper } from './pairedLanHelper.js';

const fake = `
let cancelled;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line), reply = value => console.log(JSON.stringify({ id: message.id, ...value }));
  if (message.op === 'prepare') reply({ value: { handle: String(process.pid), publicKey: 'public' } });
  if (message.op === 'sign' && message.message === 'exit') process.exit(1);
  if (message.op === 'sign' && message.message !== 'hang') reply({ value: 'signed:' + message.message });
  if (message.op === 'cancel') cancelled = message.target;
  if (message.op === 'resolve') {
    if (message.hostname === 'held.local') return;
    if (message.hostname === 'cancelled.local') return reply({ value: [String(cancelled)] });
    reply({ error: message.hostname });
  }
});
`;
const scope = { accountId: 'account', deviceId: 'desktop', computerId: 'computer', protocol: 1 };

function helper(t: TestContext, timeoutMs?: number) {
  const value = pairedLanHelper(process.execPath, ['-e', fake], timeoutMs);
  t.after(value.close);
  return value;
}
const failed = (code: PairedLanReadError['code']) => (error: unknown) =>
  error instanceof PairedLanReadError && error.code === code;

test('replies reach their own request and helper codes keep their meaning', async t => {
  const { native, transport } = helper(t);
  assert.deepEqual(await Promise.all([native.sign('1', 'key', 'a'), native.sign('1', 'key', 'b')]),
    ['signed:a', 'signed:b']);
  const { resolveLocal } = transport(scope);
  const signal = new AbortController().signal;
  await assert.rejects(resolveLocal('LAN_DENIED', signal), failed('denied'));
  await assert.rejects(resolveLocal('LAN_UNREACHABLE', signal), failed('unreachable'));
  await assert.rejects(resolveLocal('LAN_PERMISSION_DENIED', signal), failed('unreachable'));
  await assert.rejects(resolveLocal('LAN_FAILED', signal), failed('failed'));
});

test('a cancelled read is cancelled in the helper too', async t => {
  const { transport } = helper(t);
  const { resolveLocal } = transport(scope);
  const controller = new AbortController();
  const held = resolveLocal('held.local', controller.signal);
  controller.abort(new Error('left the chat'));
  await assert.rejects(held, { message: 'left the chat' });
  assert.deepEqual(await resolveLocal('cancelled.local', new AbortController().signal), ['1']);
});

test('a helper that exits or stops answering fails its requests and is replaced', async t => {
  const { native } = helper(t, 500);
  const first = (await native.prepare()).handle;
  await assert.rejects(native.sign('1', first, 'exit'), failed('failed'));
  const second = (await native.prepare()).handle;
  assert.notEqual(second, first);
  await assert.rejects(native.sign('1', second, 'hang'), failed('failed'));
  assert.notEqual((await native.prepare()).handle, second);
});

test('a missing or closed helper fails without throwing outside the request', async t => {
  const missing = pairedLanHelper('/nonexistent/lucidity-lan-helper');
  t.after(missing.close);
  await assert.rejects(missing.native.prepare(), failed('failed'));
  const closed = helper(t);
  closed.close();
  await assert.rejects(closed.native.prepare(), failed('failed'));
});
