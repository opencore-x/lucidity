import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomClient, RoomRequestTimeoutError, type ClientSocket } from './roomClient.js';
import type { HarnessRequestInput } from './types.js';
import { outOfOrderDeltas, pullId, turnId } from '../test/codeReplayCases.js';
import { describeRelayCapabilities } from './relayCapabilities.js';

const id = '01900000-0000-7000-8000-000000000001';
class Socket implements ClientSocket {
  readyState = 1;
  sent: string[] = [];
  onopen: ClientSocket['onopen'] = null;
  onmessage: ClientSocket['onmessage'] = null;
  onclose: ClientSocket['onclose'] = null;
  onerror: ClientSocket['onerror'] = null;
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
}

test('automatic attention keeps reads, live turns and outstanding requests on the same socket', async t => {
  const socket = new Socket(); let connections = 0;
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'mac', automaticControl: true,
    socket: url => {
      connections++;
      assert.equal(new URL(url).searchParams.get('control'), 'automatic');
      assert.equal(new URL(url).searchParams.get('features'), 'expanded');
      return socket;
    }, requestId: () => id });
  t.after(() => client.close());
  client.activity('background'); client.start(); socket.onopen?.({});
  const features = [...Array.from({ length: 256 }, (_, i) => `future-${i}`), 'repos', 'code'];
  const provider = { auth: 'authenticated', allowance: 'available' };
  const presence = { type: 'presence', daemonConnected: true, readOnly: false, automaticControl: 1,
    runtime: { protocol: 1, features, permissions: ['coding'], defaults: { chat: 'claude', code: 'codex' },
      providers: { claude: provider, codex: provider } },
    controlRevision: 2, deviceId: 'mac', controllerId: 'phone',
    computer: { id: 'computer', name: 'Mac', pairedAt: '2026-11-19T00:00:00.000Z', lastSeenAt: '2026-11-19T00:00:00.000Z' } };
  socket.onmessage?.({ data: JSON.stringify(presence) });
  assert.deepEqual(client.presence?.runtime?.features, features);
  assert.deepEqual(JSON.parse(socket.sent.at(-1)!), { type: 'client_activity', state: 'background' });
  const pending = client.request({ id, kind: 'repos' });
  assert.equal(JSON.parse(socket.sent.at(-1)!).kind, 'repos');
  client.activity('input'); client.takeControl();
  socket.onmessage?.({ data: JSON.stringify({ ...presence, controllerId: 'mac', controlRevision: 3 }) });
  socket.onmessage?.({ data: JSON.stringify({ kind: 'repos', requestId: id, repos: [] }) });
  assert.equal((await pending).kind, 'repos');
  client.send({ id, kind: 'code', repoId: 'repo', prompt: 'Go' });
  const command = JSON.parse(socket.sent.at(-1)!);
  assert.equal(command.type, 'client_command'); assert.equal(command.computerId, 'computer');
  assert.equal(command.revision, 3); assert.equal(command.request.prompt, 'Go');
  const saved = { id, kind: 'code' as const, repoId: 'repo', prompt: 'Saved message' };
  assert.throws(() => client.send(saved, { retainControl: true }), /needs control/);
  socket.onmessage?.({ data: JSON.stringify({ ...presence, automaticControl: undefined }) });
  assert.throws(() => client.send(saved, { retainControl: true }), /needs control/);
  socket.onmessage?.({ data: JSON.stringify({ ...presence, guardedCodeSend: 1 }) });
  assert.throws(() => client.send(saved, { retainControl: true }), /needs control/);
  socket.onmessage?.({ data: JSON.stringify({ ...presence, guardedCodeSend: 1, controllerId: 'mac', controlRevision: 4 }) });
  client.send(saved, { retainControl: true });
  const resumed = JSON.parse(socket.sent.at(-1)!);
  assert.equal(resumed.claimAttention, false);
  assert.equal(resumed.revision, 4);
  assert.equal(resumed.request.prompt, 'Saved message');
  const upload = { id, kind: 'file-upload' as const, command: { action: 'finish' as const, fileId: id } };
  const beforeUpload = socket.sent.length;
  await assert.rejects(client.request(upload, undefined, { retainControl: true }), /needs control/);
  assert.equal(socket.sent.length, beforeUpload, 'Code capability alone cannot guard a file upload');
  socket.onmessage?.({ data: JSON.stringify({ ...presence, guardedCodeSend: 1, guardedFileUpload: 1,
    controllerId: 'mac', controlRevision: 5 }) });
  const uploaded = client.request(upload, undefined, { retainControl: true });
  const guardedUpload = JSON.parse(socket.sent.at(-1)!);
  socket.onmessage?.({ data: JSON.stringify({ kind: 'file-upload', requestId: id, receipt: { fileId: id, offset: 0, ready: true } }) });
  assert.equal((await uploaded).kind, 'file-upload');
  assert.deepEqual(guardedUpload, {
    type: 'client_command', computerId: 'computer', revision: 5, claimAttention: false, request: { ...upload, senderKind: 'human' },
  });
  assert.equal(connections, 1); assert.equal(socket.readyState, 1);
});

test('device names travel with stable identity and renaming keeps the socket open', t => {
  const socket = new Socket();
  let handshake = '';
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'stable-mac', deviceProfile: { name: 'Mac mini', kind: 'desktop' },
    socket: url => { handshake = url; return socket; }, requestId: () => id });
  t.after(() => client.close());
  client.start(); socket.onopen?.({});
  assert.equal(new URL(handshake).searchParams.get('deviceName'), 'Mac mini');
  client.renameDevice('Mac mini');
  assert.equal(socket.sent.length, 0, 'an older relay must not receive an unknown control frame');
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true, devices: [] }) });
  client.renameDevice('Office Mac');
  assert.deepEqual(JSON.parse(socket.sent.at(-1)!), { type: 'client_hello', name: 'Office Mac', kind: 'desktop' });
  assert.equal(socket.readyState, 1);
  assert.throws(() => client.renameDevice('   '));
  client.takeControl();
  assert.equal(new URL(handshake).searchParams.get('deviceName'), 'Office Mac');
  assert.equal(new URL(handshake).searchParams.get('device'), 'stable-mac');
});

test('local computer association survives rename and reconnect and can be cleared without transferring control', t => {
  const socket = new Socket(); let handshake = '';
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'access-id',
    deviceProfile: { name: 'Mac mini', kind: 'desktop', localComputerId: 'service-id' },
    socket: url => { handshake = url; return socket; }, requestId: () => id });
  t.after(() => client.close());
  client.start(); socket.onopen?.({});
  assert.equal(new URL(handshake).searchParams.get('localComputerId'), 'service-id');
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true,
    devices: [{ id: 'access-id', name: 'Mac mini', kind: 'desktop', connected: true, localComputerId: 'service-id' }] }) });
  assert.equal(client.presence?.devices?.[0]?.localComputerId, 'service-id');
  client.renameDevice('Office Mac');
  assert.deepEqual(JSON.parse(socket.sent.at(-1)!), { type: 'client_hello', name: 'Office Mac', kind: 'desktop', localComputerId: 'service-id' });
  client.identifyDevice({ name: 'Office Mac', kind: 'desktop' });
  assert.deepEqual(JSON.parse(socket.sent.at(-1)!), { type: 'client_hello', name: 'Office Mac', kind: 'desktop' });
  assert.equal(socket.readyState, 1);
  client.takeControl();
  assert.equal(new URL(handshake).searchParams.has('localComputerId'), false);
  assert.equal(new URL(handshake).searchParams.get('device'), 'access-id');
});

test('response timeouts identify the operation without exposing file contents or replaying it', async t => {
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', socket: () => socket,
    requestId: () => id, requestTimeoutMs: 5 });
  t.after(() => client.close());
  client.start(); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  await assert.rejects(client.request({ id, kind: 'workspace-io', command: { repoId: 'repo', checkout: true,
    operation: { action: 'read', path: 'private-file.txt' } } }), error => {
    assert.ok(error instanceof RoomRequestTimeoutError);
    assert.equal(error.requestId, id); assert.equal(error.readOnly, true);
    assert.match(error.message, /file preview/); assert.doesNotMatch(error.message, /private-file|saved history/);
    return true;
  });
  assert.equal(socket.sent.length, 1, 'the transport never resends an uncertain request itself');
});

test('timeout retry eligibility is limited to explicit reads', () => {
  const reads: HarnessRequestInput[] = [
    { id, kind: 'repos' }, { id, kind: 'getConfig' },
    { id, kind: 'provider-accounts', command: { action: 'list', inspectCurrent: true } },
    { id, kind: 'attachment-session' },
    { id, kind: 'attachment-peer', computerId: 'mac', offer: 'offer' },
    { id, kind: 'attachment-read', command: { attachmentId: id, requestId: id, offset: 0, length: 1 } },
    { id, kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } },
    { id, kind: 'workspaces', command: { action: 'model-settings', repoId: 'repo', checkout: true } },
  ];
  for (const request of reads) assert.equal(new RoomRequestTimeoutError(request).readOnly, true);
  const mutations: HarnessRequestInput[] = [
    { id, kind: 'code', repoId: 'repo', prompt: 'Change code' },
    { id, kind: 'steer', targetId: id, prompt: 'Change direction' },
    { id, kind: 'provider-accounts', command: { action: 'check', provider: 'claude', accountId: 'current' } },
    { id, kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true, open: true } },
    { id, kind: 'workspaces', command: { action: 'save-model-settings', repoId: 'repo', checkout: true } },
    { id, kind: 'workspaces', command: { action: 'refresh-title', repoId: 'repo', workerId: id } },
    { id, kind: 'workspace-io', command: { repoId: 'repo', checkout: true, operation: { action: 'push' } } },
  ];
  for (const request of mutations) {
    const error = new RoomRequestTimeoutError(request);
    assert.equal(error.readOnly, false); assert.match(error.message, /may still finish/);
  }
});

test('correlated daemon failures retain structured identity without changing the message', async t => {
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', socket: () => socket, requestId: () => id });
  t.after(() => client.close()); client.start(); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  const request = client.request({ id, kind: 'repos' });
  socket.onmessage?.({ data: JSON.stringify({ type: 'error', requestId: id, code: 'daemon_updating', message: 'Update underway' }) });
  await assert.rejects(request, error => error instanceof Error && error.message === 'Update underway' && 'code' in error && error.code === 'daemon_updating');
});

test('aborting a request releases its waiter without affecting the socket or another request', async t => {
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', socket: () => socket, requestId: () => id });
  t.after(() => client.close()); client.start(); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  const controller = new AbortController();
  const old = client.request({ id, kind: 'repos' }, controller.signal);
  const fresh = client.request({ id: pullId, kind: 'repos' });
  controller.abort();
  await assert.rejects(old, /Stopped waiting/);
  const sent = socket.sent.length;
  await assert.rejects(client.request({ id: turnId, kind: 'repos' }, controller.signal), { name: 'AbortError' });
  assert.equal(socket.sent.length, sent);
  socket.onmessage?.({ data: JSON.stringify({ type: 'error', requestId: id, message: 'Old daemon' }) });
  socket.onmessage?.({ data: JSON.stringify({ kind: 'repos', requestId: pullId, repos: [] }) });
  assert.equal((await fresh).kind, 'repos');
  assert.equal(client.connected, true);
});

test('the client keeps what the relay says it accepts, and a relay that says nothing leaves it unknown', t => {
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'mac', socket: () => socket, requestId: () => id });
  t.after(() => client.close());
  client.start(); socket.onopen?.({});
  const relay = describeRelayCapabilities();
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true, relay }) });
  assert.deepEqual(client.presence?.relay, relay);
  // An older relay sends no description, and a newer one may send a shape this build cannot read.
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  assert.equal(client.presence?.relay, undefined);
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true, relay: { from: 'the future' } }) });
  assert.equal(client.presence?.daemonConnected, true);
  assert.equal(client.presence?.relay, undefined);
});

test('watched output repairs a gap after a lost pull without replaying work', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'mac', socket: () => socket, requestId: () => pullId });
  t.after(() => client.close());
  const text: unknown[] = [];
  client.subscribe(event => { if (event.type === 'frame' && event.frame.type === 'delta') text.push(event.frame.text); });
  client.start(); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  client.watchTurn(turnId, 1);
  socket.onmessage?.({ data: JSON.stringify(outOfOrderDeltas[1]) });
  const pulls = () => socket.sent.map(frame => JSON.parse(frame)).filter(frame => frame.kind === 'pull');
  assert.deepEqual(text, []);
  assert.deepEqual(pulls().map(frame => frame.sinceSeq), [1]);
  t.mock.timers.tick(5_000);
  assert.deepEqual(pulls().map(frame => frame.sinceSeq), [1, 1]);
  for (const frame of outOfOrderDeltas.slice(1)) socket.onmessage?.({ data: JSON.stringify(frame) });
  assert.deepEqual(text, ['B', 'C']);
  t.mock.timers.tick(20_000);
  assert.equal(pulls().length, 2);
});

test('an unrepaired gap falls back to history after three output pulls', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const socket = new Socket();
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'mac', socket: () => socket, requestId: () => pullId });
  t.after(() => client.close());
  const reads: string[] = [];
  client.subscribe(event => { if (event.type === 'history-required') reads.push(event.requestId); });
  client.start(); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  client.watchTurn(turnId, 1);
  socket.onmessage?.({ data: JSON.stringify(outOfOrderDeltas[1]) });
  for (let i = 0; i < 4; i++) t.mock.timers.tick(5_000);
  assert.deepEqual(reads, [turnId]);
  assert.deepEqual(socket.sent.map(frame => JSON.parse(frame).kind), ['pull', 'pull', 'pull']);
});

test('Desktop wake coalesces backoff and late events without taking control again', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const sockets: Socket[] = [], urls: string[] = [];
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', retryMs: 1000,
    requestId: () => id, socket: url => { urls.push(url); const socket = new Socket(); sockets.push(socket); return socket; } });
  t.after(() => client.close());
  client.start();
  sockets[0]!.onopen?.({});
  const late = sockets[0]!.onclose!;
  late({ code: 1006 });
  for (let i = 0; i < 8; i++) client.resume();
  assert.equal(sockets.length, 2);
  assert.equal(new URL(urls[1]!).searchParams.has('takeover'), false);
  late({ code: 4401 });
  sockets[1]!.onopen?.({});
  sockets[1]!.onmessage?.({ data: JSON.stringify({ type: 'presence', daemonConnected: true }) });
  client.resume();
  assert.equal(sockets[1]!.sent.at(-1), '{"t":"ka"}');
  sockets[1]!.onmessage?.({ data: '{"t":"kb"}' });
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  assert.ok(client.presence?.daemonConnected);
});

test('measures synthetic wake recovery after a reported drop and on a silent open socket', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000 });
  const measure = (wakeDelay: number, resume: boolean, silent = false) => {
    let readyAt = 0;
    const sockets: Socket[] = [];
    const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', retryMs: 1000, requestId: () => id,
      socket: () => {
        const socket = new Socket();
        if (sockets.length) setTimeout(() => {
          socket.onopen?.({});
          socket.onmessage?.({ data: '{"type":"presence","daemonConnected":true}' });
        }, 60);
        sockets.push(socket);
        return socket;
      } });
    client.subscribe(event => {
      if (event.type === 'connection' && event.presence?.daemonConnected) readyAt = Date.now();
    });
    client.start();
    sockets[0]!.onopen?.({});
    const oldInbound = sockets[0]!.onmessage!;
    if (silent) sockets[0]!.onmessage?.({ data: '{"type":"presence","daemonConnected":true}' });
    else sockets[0]!.onclose?.({ code: 1006 });
    readyAt = 0;
    t.mock.timers.tick(wakeDelay);
    const wake = Date.now();
    if (resume) for (let i = 0; i < 8; i++) client.resume();
    if (silent && resume) assert.deepEqual(sockets[0]!.sent, ['{"t":"ka"}']);
    // Advance in small steps so nested fake timers use the simulated dial's actual time.
    for (let elapsed = 0; !readyAt && elapsed <= 41_100; elapsed += 10) t.mock.timers.tick(10);
    oldInbound({ data: '{"type":"presence","daemonConnected":false}' });
    assert.equal(client.presence?.daemonConnected, true);
    client.close();
    assert.equal(sockets.length, 2);
    assert.ok(readyAt);
    return readyAt - wake;
  };
  const summarize = (values: number[]) => {
    const sorted = values.toSorted((a, b) => a - b);
    return { n: sorted.length, p50: sorted[9], p95: sorted[18], max: sorted[19] };
  };
  const wakes = Array.from({ length: 20 }, (_, i) => 10 + i * 10);
  const baseline = summarize(wakes.map(ms => measure(ms, false)));
  const supervised = summarize(wakes.map(ms => measure(ms, true)));
  assert.deepEqual(baseline, { n: 20, p50: 950, p95: 1040, max: 1050 });
  assert.deepEqual(supervised, { n: 20, p50: 60, p95: 60, max: 60 });
  const silentBaseline = summarize(wakes.map(ms => measure(ms, false, true)));
  const silentSupervised = summarize(wakes.map(ms => measure(ms, true, true)));
  assert.deepEqual(silentBaseline, { n: 20, p50: 40_950, p95: 41_040, max: 41_050 });
  assert.deepEqual(silentSupervised, { n: 20, p50: 810, p95: 810, max: 810 });
  t.diagnostic(JSON.stringify({ units: 'ms', interval: 'wake to daemon presence', reportedDrop: { baseline, supervised },
    silentOpen: { baseline: silentBaseline, supervised: silentSupervised } }));
});

test('wake proof preserves a pending read and a failed probe write redials immediately', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000 });
  const sockets: Socket[] = [];
  const client = new RoomClient({ url: 'ws://fixture', deviceId: 'desktop', requestId: () => id,
    socket: () => { const socket = new Socket(); sockets.push(socket); return socket; } });
  t.after(() => client.close());
  client.start();
  const first = sockets[0]!;
  first.onopen?.({});
  first.onmessage?.({ data: '{"type":"presence","daemonConnected":true}' });
  const read = client.request({ id, kind: 'repos' });
  client.resume();
  t.mock.timers.tick(100);
  first.onmessage?.({ data: JSON.stringify({ kind: 'repos', requestId: id, repos: [] }) });
  assert.equal((await read).kind, 'repos');
  t.mock.timers.tick(750);
  assert.equal(sockets.length, 1);
  first.send = () => { throw new Error('closed pipe'); };
  client.resume();
  assert.equal(sockets.length, 2);
  sockets[1]!.onclose?.({ code: 4401 });
  client.resume();
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
});
