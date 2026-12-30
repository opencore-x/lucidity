import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PAIRED_LAN_LEASE_MS } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { PAIRED_LAN_WRITE_BYTES, PAIRED_LAN_WRITE_PATH } from '../../packages/shared/dist/pairedLanWrites.js';
import { deliverFrozenCode, HostWriteReplySchema, type CodeSendReply } from '../../packages/shared/src/index.js';
import { computer, macOnly, repoId } from './pairedLanComputer.js';

const state = async (reply: Promise<CodeSendReply>) => (await reply).state;

test('a message that arrives over Wi-Fi and the relay runs once', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  assert.deepEqual(lease.enrollment.lease.write, { worktrees: f.targets.slice(0, 1) });
  const route = f.route(lease), frozen = f.message(f.phone);
  assert.equal(await state(route.send(frozen)), 'receipt');
  await f.lanes.drain();
  assert.equal(await state(route.send(frozen)), 'receipt');
  f.queue.enqueue(JSON.parse(frozen.body));
  await f.lanes.drain();
  assert.deepEqual(f.starts, [frozen.id]);
  assert.equal(f.accepted(frozen.id), 1);
});

test('a Wi-Fi write envelope requires a Worktree even when same-Mac sends allow Main', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  const worktree = f.message(f.phone);
  const envelope = JSON.parse(f.envelope(lease, 'paired-lan-send', worktree));
  delete envelope.message.workerId;
  for (const kind of ['paired-lan-send', 'paired-lan-receipt']) {
    envelope.kind = kind;
    assert.equal((await f.post(lease, PAIRED_LAN_WRITE_PATH, JSON.stringify(envelope))).status, 403);
  }
  assert.deepEqual(f.starts, []);
});

test('after a lost Wi-Fi reply the client asks for a receipt and does not send again', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lan = f.route(await f.enroll(f.phone)), frozen = f.message(f.phone);
  let resent = 0;
  const reply = await deliverFrozenCode(frozen, {
    recovering: false, save: async () => {},
    current: () => ({ scope: frozen.scope, repoId, workerId: frozen.workerId, revision: frozen.revision }),
    routes: [
      { ...lan, async send(input) { await lan.send(input); return { state: 'unavailable' }; } },
      { kind: 'relay',
        async receipt(input) {
          const { delivery } = await f.workspaces.command({ action: 'delivery-status', repoId: input.repoId,
            workerId: input.workerId, requestId: input.id });
          return { state: 'receipt', value: delivery! };
        },
        async send() { resent++; return { state: 'unavailable' }; } },
    ],
  });
  await f.lanes.drain();
  assert.equal(reply.state, 'receipt');
  assert.equal(resent, 0);
  assert.deepEqual(f.starts, [frozen.id]);
});

test('another device taking control ends the first one\'s sends, and only the holder is granted them', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone), phone = f.route(lease);
  assert.equal(await state(phone.send(f.message(f.phone))), 'receipt');
  await f.lanes.drain();
  assert.equal((await f.enroll(f.desktop)).enrollment.lease.write, undefined);

  f.takeControl(f.desktop);
  const refused = f.message(f.phone);
  assert.equal(await state(phone.send(refused)), 'denied');
  assert.equal(await state(phone.receipt(refused)), 'denied');
  assert.equal(await state(f.route(await f.enroll(f.desktop)).send(f.message(f.desktop))), 'receipt');

  f.takeControl(f.phone);
  // Control came back in a new tenure, so the old grant judges nothing until the phone enrolls again.
  assert.equal(await state(phone.send(refused)), 'unavailable');
  assert.equal(await state(f.route(await f.enroll(f.phone)).send(refused)), 'receipt');
  await f.lanes.drain();
  assert.equal(f.starts.length, 3);
});

test('a removed device, a changed pairing and an expired lease end sends', macOnly, async t => {
  for (const end of ['removed', 'pairing', 'expired'] as const) {
    const f = await computer(t);
    f.takeControl(f.phone);
    const route = f.route(await f.enroll(f.phone)), frozen = f.message(f.phone);
    if (end === 'removed') {
      f.removed.add(f.phone.record);
      await f.service.refresh();
    } else if (end === 'pairing') f.runtime.generation = 'b'.repeat(64);
    else f.advance(PAIRED_LAN_LEASE_MS + 1);
    assert.equal(await state(route.send(frozen)), 'denied', end);
    assert.equal(await state(route.receipt(frozen)), 'denied', end);
    assert.deepEqual(f.starts, [], end);
  }
});

test('an agent restart ends sends and keeps reads, and a drain judges nothing', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone), frozen = f.message(f.phone);
  void f.admission.pause();
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  f.admission.resume();
  await f.restartAgent();
  const probe = await f.post(lease, '/v1/paired-reads',
    JSON.stringify({ kind: 'paired-lan-probe', scope: lease.enrollment.pair.peer }));
  assert.equal(probe.status, 200);
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  assert.equal(await state(f.route(lease).receipt(frozen)), 'unavailable');
  assert.deepEqual(f.starts, []);
});

test('a read lease never permits a send', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone, null);
  assert.equal(lease.enrollment.lease.write, undefined);
  const frozen = f.message(f.phone);
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  // Nor through the read path, which knows no write kinds.
  assert.equal((await f.post(lease, '/v1/paired-reads', f.envelope(lease, 'paired-lan-send', frozen))).status, 403);
  await f.lanes.drain();
  assert.deepEqual(f.starts, []);
});

test('a Worker outside the list and a request naming another lease are refused', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  assert.equal(await state(f.route(lease).send(f.message(f.phone, f.targets[1]))), 'denied');
  const other = await f.post(lease, PAIRED_LAN_WRITE_PATH, JSON.stringify({
    ...JSON.parse(f.envelope(lease, 'paired-lan-send', f.message(f.phone))),
    binding: { ...f.binding(lease), leaseId: randomUUID() } }));
  assert.equal(other.status, 403);
  assert.deepEqual(f.starts, []);
});

test('a send may be 256 KiB and a read stays at 16 KiB', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  // The longest prompt Code accepts, well past what a read may carry.
  const large = f.message(f.phone, f.targets[0], '€'.repeat(8000));
  const body = f.envelope(lease, 'paired-lan-send', large);
  assert.ok(Buffer.byteLength(body) > 16 * 1024);
  const full = body + ' '.repeat(PAIRED_LAN_WRITE_BYTES - Buffer.byteLength(body));
  assert.equal((await f.post(lease, PAIRED_LAN_WRITE_PATH, full + ' ').catch(() => ({ status: 413 }))).status, 413);
  assert.deepEqual(f.starts, []);
  assert.equal(HostWriteReplySchema.parse(JSON.parse((await f.post(lease, PAIRED_LAN_WRITE_PATH, full)).body)).state, 'receipt');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [large.id]);
  assert.equal((await f.post(lease, '/v1/paired-reads', ' '.repeat(16 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413);
});

test('with either switch off a write offer gets a read lease', macOnly, async t => {
  for (const [switches, status] of [[{ agent: false }, 404], [{ api: false }, 200]] as const) {
    const f = await computer(t, switches);
    f.takeControl(f.phone);
    const lease = await f.enroll(f.phone);
    assert.equal(lease.enrollment.lease.write, undefined);
    const reply = await f.post(lease, PAIRED_LAN_WRITE_PATH, f.envelope(lease, 'paired-lan-send', f.message(f.phone)));
    assert.equal(reply.status, status);
    assert.equal(await state(f.route(lease).send(f.message(f.phone))), 'unavailable');
    assert.deepEqual(f.starts, []);
  }
});
