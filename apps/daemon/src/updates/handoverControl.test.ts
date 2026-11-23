import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { startHandoverControl, requestHandoverControl, waitForHandover, type HandoverControlDescriptor } from './handoverControl.js';

const id = 'cd8c87f9-4450-4f5f-9929-d280bc8e2114';
const signatureHeader = 'x-lucidity-handover-signature';
function sign(key: string, direction: 'request' | 'reply', body: string) {
  return createHmac('sha256', Buffer.from(key, 'hex')).update(`lucidity-handover-v1:${direction}\n`).update(body).digest('hex');
}
function command(d: HandoverControlDescriptor) {
  return { protocol: 1, instance: d.instance, request: randomUUID(), issuedAt: Date.now(), action: 'prepare', id };
}
function post(d: HandoverControlDescriptor, body: string, signature = sign(d.key, 'request', body), extra: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; signature: unknown }>((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: d.port, path: '/handover', method: 'POST', agent: false,
      headers: { 'Content-Type': 'application/json', [signatureHeader]: signature, ...extra } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString(), signature: res.headers[signatureHeader] }));
      res.on('error', reject);
    });
    req.on('error', reject); req.end(body);
  });
}
async function fixture(t: TestContext) {
  const calls: string[] = [];
  const control = await startHandoverControl({
    async prepareHandover(owner) { calls.push(`prepare:${owner}`); },
    async cancelHandover(owner) { calls.push(`cancel:${owner}`); },
  });
  t.after(() => control.close());
  return { ...control, calls };
}

test('local control authenticates commands and receipts without transmitting its key', async t => {
  const f = await fixture(t);
  assert.equal((await requestHandoverControl(f.descriptor, 'prepare', id)).state, 'prepared');
  await waitForHandover(f.descriptor, 'cancel', id);
  assert.deepEqual(f.calls, [`prepare:${id}`, `cancel:${id}`]);
  const raw = await post(f.descriptor, JSON.stringify(command(f.descriptor)));
  assert.equal(raw.status, 200);
  assert.equal(raw.signature, sign(f.descriptor.key, 'reply', raw.body));
  assert.equal(raw.body.includes(f.descriptor.key), false);
});

test('bad authentication, modified commands, stale instances and replays never invoke service', async t => {
  const f = await fixture(t), body = JSON.stringify(command(f.descriptor));
  assert.equal((await post(f.descriptor, body, '0'.repeat(64))).status, 401);
  assert.equal((await post(f.descriptor, body.replace('prepare', 'cancel'), sign(f.descriptor.key, 'request', body))).status, 401);
  for (const change of [{ instance: randomUUID() }, { issuedAt: Date.now() - 31_000 }, { issuedAt: Date.now() + 31_000 }])
    assert.equal((await post(f.descriptor, JSON.stringify({ ...command(f.descriptor), ...change }))).status, 401);
  assert.equal(f.calls.length, 0);
  assert.equal((await post(f.descriptor, body)).status, 200);
  assert.equal((await post(f.descriptor, body)).status, 409);
  assert.equal(f.calls.length, 1);
  const replacement = await fixture(t);
  await assert.rejects(requestHandoverControl({ ...f.descriptor, port: replacement.descriptor.port }, 'prepare', id), /Unverified/);
  assert.equal(replacement.calls.length, 0);
});

test('malformed, browser-origin, unknown and excessive input cannot reach handover', async t => {
  const f = await fixture(t);
  for (const value of ['{', JSON.stringify({ ...command(f.descriptor), shell: 'anything' }),
    JSON.stringify({ ...command(f.descriptor), action: 'stop' }), JSON.stringify({ ...command(f.descriptor), id: 'bad' })])
    assert.equal((await post(f.descriptor, value)).status, 400);
  assert.equal((await post(f.descriptor, JSON.stringify(command(f.descriptor)), undefined, { Origin: 'http://localhost' })).status, 400);
  // Stream overflow may close the socket instead of returning an HTTP response.
  const oversized = await post(f.descriptor, 'x'.repeat(4096)).catch(() => ({ status: 400 }));
  assert.notEqual(oversized.status, 200);
  assert.equal(f.calls.length, 0);
});

test('long drain is polled without accumulating waiters or implicitly cancelling on deadline/close', async t => {
  let finish!: () => void, cancellations = 0;
  const drain = new Promise<void>(resolve => { finish = resolve; });
  const control = await startHandoverControl({ prepareHandover: () => drain, async cancelHandover() { cancellations++; } });
  t.after(() => control.close());
  assert.equal((await requestHandoverControl(control.descriptor, 'prepare', id)).state, 'pending');
  await assert.rejects(waitForHandover(control.descriptor, 'prepare', id, 50), /deadline|timed out/);
  for (let i = 0; i < 20; i++) assert.equal((await requestHandoverControl(control.descriptor, 'prepare', id)).state, 'pending');
  assert.equal(cancellations, 0);
  finish();
  await waitForHandover(control.descriptor, 'prepare', id);
  await control.close(); await control.close();
  assert.equal(cancellations, 0);
});

test('failed drain returns a generic authenticated failure, never a replacement receipt', async t => {
  const control = await startHandoverControl({
    async prepareHandover() { throw Error('secret path and account'); },
    async cancelHandover() { throw Error('secret path and account'); },
  });
  t.after(() => control.close());
  const reply = await requestHandoverControl(control.descriptor, 'prepare', id);
  assert.equal(reply.state, 'failed');
  assert.equal(JSON.stringify(reply).includes('secret'), false);
  await assert.rejects(waitForHandover(control.descriptor, 'cancel', id), /operation failed/);
});

test('forged, replayed, mismatched and reflected replies cannot authorize replacement', async t => {
  const d: HandoverControlDescriptor = { protocol: 1, port: 1, instance: randomUUID(), key: 'a'.repeat(64) };
  let mode = 'unsigned', captured = '';
  const fake = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const original = Buffer.concat(chunks).toString(), c = JSON.parse(original);
      let body = JSON.stringify({ ...c, state: 'prepared' });
      if (mode === 'replay') body = captured;
      if (mode === 'wrong-owner') body = JSON.stringify({ ...c, id: randomUUID(), state: 'prepared' });
      if (mode === 'wrong-action') body = JSON.stringify({ ...c, state: 'cancelled' });
      if (mode === 'wrong-shutdown') body = JSON.stringify({ ...c, state: 'stopping' });
      if (mode === 'oversized') body = 'x'.repeat(4096);
      if (mode === 'reflected') body = original;
      if (mode !== 'unsigned') res.setHeader(signatureHeader, sign(d.key, mode === 'reflected' ? 'request' : 'reply', body));
      if (mode === 'capture') captured = body;
      res.end(body);
    });
  });
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => { fake.close(() => resolve()); fake.closeAllConnections(); }));
  d.port = (fake.address() as { port: number }).port;
  await assert.rejects(requestHandoverControl(d, 'prepare', id), /Unverified/);
  mode = 'capture'; assert.equal((await requestHandoverControl(d, 'prepare', id)).state, 'prepared');
  for (const next of ['replay', 'wrong-owner', 'wrong-action', 'wrong-shutdown', 'oversized', 'reflected']) {
    mode = next; await assert.rejects(requestHandoverControl(d, 'prepare', id));
  }
});

test('a nonresponsive endpoint has a bounded client deadline', async t => {
  const fake = createServer(() => {});
  await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => { fake.close(() => resolve()); fake.closeAllConnections(); }));
  const d: HandoverControlDescriptor = { protocol: 1, port: (fake.address() as { port: number }).port, instance: randomUUID(), key: 'a'.repeat(64) };
  await assert.rejects(requestHandoverControl(d, 'prepare', id, 30), /timed out; outcome is unknown/);
});

test('replay tracking refuses excess requests instead of dropping unexpired protection', async t => {
  const f = await fixture(t), first = JSON.stringify(command(f.descriptor));
  assert.equal((await post(f.descriptor, first)).status, 200);
  for (let i = 1; i < 512; i++) assert.equal((await post(f.descriptor, JSON.stringify(command(f.descriptor)))).status, 200);
  assert.equal((await post(f.descriptor, JSON.stringify(command(f.descriptor)))).status, 503);
  assert.equal((await post(f.descriptor, first)).status, 409);
  assert.equal(f.calls.length, 512);
});

test('a slow incomplete request body is closed without invoking the service', async t => {
  const f = await fixture(t);
  await new Promise<void>((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: f.descriptor.port, path: '/handover', method: 'POST',
      headers: { 'Content-Type': 'application/json' }, agent: false });
    const timer = setInterval(() => req.write(' '), 50);
    const deadline = setTimeout(() => { req.destroy(); reject(Error('Incomplete body was not bounded')); }, 8000);
    req.once('error', () => { clearInterval(timer); clearTimeout(deadline); resolve(); });
    req.once('response', res => { res.resume(); clearInterval(timer); clearTimeout(deadline); reject(Error('Incomplete body unexpectedly received a reply')); });
    req.write('{');
  });
  assert.equal(f.calls.length, 0);
});

test('cancellation invalidates a prepared reply still being assembled', async t => {
  let cancellations = 0;
  const control = await startHandoverControl({
    async prepareHandover() {}, async cancelHandover() { cancellations++; },
  });
  t.after(() => control.close());
  const { createConnection } = await import('node:net');
  const response = await new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: control.descriptor.port });
    const chunks: Buffer[] = [];
    socket.setTimeout(5000, () => socket.destroy(Error('Pipelined request timed out')));
    socket.on('data', chunk => chunks.push(chunk));
    socket.once('error', reject);
    socket.once('end', () => resolve(Buffer.concat(chunks).toString()));
    socket.once('connect', () => {
      const messages = ['prepare', 'cancel'].map(action => {
        const body = JSON.stringify({ ...command(control.descriptor), action });
        return `POST /handover HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n${signatureHeader}: ${sign(control.descriptor.key, 'request', body)}\r\n\r\n${body}`;
      });
      socket.write(messages.join(''));
    });
  });
  assert.equal(cancellations, 1);
  const [headers, body] = response.split('\r\n\r\n');
  const length = Number(/content-length: (\d+)/i.exec(headers!)![1]);
  assert.equal(JSON.parse(body!.slice(0, length)).state, 'pending');
});
