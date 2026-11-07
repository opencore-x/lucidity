import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket, WebSocketServer } from 'ws';
import { uuidv7 } from 'uuidv7';
import { RoomClient, type RoomFrame } from '@lucidity/shared/room-client';
import type { WorkspaceRun, WorkspaceModelPreferences } from '@lucidity/shared';
import { RemoteWorkbench } from './workbench.js';
import type { Snapshot, HostEvent } from './protocol.js';

const config = {
  chatProvider: 'claude', codeProvider: 'claude', chatModel: 'sonnet', codeModel: 'opus', chatEffort: 'low', codeEffort: 'high',
  reflect: false, allowInPlace: true, briefingTime: '08:00', weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
  delivery: 'stdout', machineName: 'Fixture', timezone: null, capabilities: { tasks: false, memory: false, connected: false },
  agentMode: 'off', apiUrl: 'http://fixture', chatPort: 4849, shellCwd: '/fixture', vaultPath: '/fixture', notesPath: null,
  workspaceRoot: null, repos: [{ id: 'repo', path: '/fixture/repo' }], repoRoots: [], hasOauthToken: false,
};
async function until(condition: () => boolean) {
  for (let i = 0; i < 300; i++) { if (condition()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail('The fixture did not reach the expected state.');
}
async function fixture() {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  const address = wss.address(); if (!address || typeof address === 'string') throw new Error('No TCP port');
  const port = address.port;
  const requests: RoomFrame[] = [], runs = new Map<string, WorkspaceRun>();
  const preferences = new Map<string, WorkspaceModelPreferences>();
  let computer = 'host-one', holdAcceptance = false;
  let holdHistory: ((release: () => void) => void) | undefined;
  const presence = (readOnly = true) => ({ type: 'presence', readOnly, daemonConnected: true,
    computer: { id: computer, name: 'Fixture host', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() } });
  const broadcast = (frame: RoomFrame) => { for (const socket of wss.clients) if (socket.readyState === 1) socket.send(JSON.stringify(frame)); };
  const append = (id: string, event: RoomFrame) => {
    const run = runs.get(id)!;
    const frame = { ...event, requestId: id, seq: run.frames.length + 1 };
    run.frames.push(frame); run.terminated ||= ['done', 'error', 'cancelled'].includes(String(event.type));
    broadcast(frame); return frame;
  };
  const accept = (request: RoomFrame) => {
    const id = String(request.id);
    runs.set(id, { requestId: id, prompt: String(request.prompt), frames: [], terminated: false });
    append(id, { type: 'accepted', scope: { kind: 'code', repoId: 'repo', mode: 'in-place' } });
    append(id, { type: 'queue_state', state: request.afterRequestId ? 'queued' : 'running' });
  };
  const initial = uuidv7();
  accept({ id: initial, prompt: 'Started on my phone' });
  append(initial, { type: 'done', text: 'Saved answer from mobile', sessionId: 'canonical-phone-session' });
  wss.on('connection', (socket, request) => {
    const takeover = new URL(request.url!, 'http://fixture').searchParams.get('takeover') === '1';
    socket.send(JSON.stringify(presence(!takeover)));
    socket.on('message', (raw) => {
      const request = JSON.parse(raw.toString()); requests.push(request);
      const reply = (body: RoomFrame) => { if (socket.readyState === 1) socket.send(JSON.stringify({ requestId: request.id, ...body })); };
      if (request.t === 'ka') { reply({ t: 'kb' }); return; }
      if (request.kind === 'repos') reply({ kind: 'repos', repos: [{ id: 'repo', branch: 'main', allowInPlace: true }] });
      if (request.kind === 'getConfig') reply({ kind: 'config', config });
      if (request.kind === 'models') reply({ kind: 'models', provider: request.provider, models: [{ id: request.provider === 'claude' ? 'opus' : 'gpt-fixture', label: 'Fixture model', efforts: ['high'], isDefault: true, defaultEffort: 'high' }] });
      if (request.kind === 'workspaces') {
        const command = request.command;
        if (command.action === 'history') {
          const snapshot = structuredClone({ workers: [], runs: [...runs.values()], checkout: { repoId: 'repo', conversationId: 'checkout', revision: '0', resume: 'canonical-phone-session' } });
          const release = () => reply({ kind: 'workspaces', snapshot });
          if (holdHistory) { const hold = holdHistory; holdHistory = undefined; hold(release); } else release();
        } else if (command.action === 'list') reply({ kind: 'workspaces', snapshot: { workers: [], scope: { repoIds: ['repo'], revision: 0 } } });
        else if (command.action === 'model-settings' || command.action === 'save-model-settings') {
          if (command.modelPreferences) preferences.set(command.provider, command.modelPreferences);
          reply({ kind: 'workspaces', snapshot: { workers: [], modelPreferences: preferences.get(command.provider) ?? null } });
        } else reply({ type: 'error', message: 'Unsupported fixture command' });
      }
      if (request.kind === 'code' && !holdAcceptance) accept(request);
      if (request.kind === 'pull') for (const frame of runs.get(request.targetId)?.frames ?? []) {
        if (Number(frame.seq) > request.sinceSeq) socket.send(JSON.stringify(frame));
      }
      if (request.kind === 'cancel') append(request.targetId, { type: 'cancelled' });
      if (request.kind === 'permission') {
        append(request.targetId, { type: 'approval_resolved', id: request.approvalId }); reply({ kind: 'control', accepted: true });
      }
      if (request.kind === 'queue-control') {
        append(request.targetId, { type: 'cancelled', queueAction: 'cancel' }); reply({ kind: 'control', accepted: true });
      }
    });
  });
  const clients: RoomClient[] = [], workbenches: RemoteWorkbench[] = [];
  function desktop(account = 'owner') {
    const events: HostEvent[] = [];
    const client = new RoomClient({ url: `ws://127.0.0.1:${port}`, deviceId: uuidv7(), socket: (url) => new WebSocket(url), requestId: uuidv7, retryMs: 5 });
    const connection = { client, get view() { return { auth: 'signed-in' as const, account: { id: account, name: 'Fixture', email: 'fixture@example.com' }, connected: client.connected, presence: client.presence }; }, subscribe: client.subscribe.bind(client) };
    const workbench = new RemoteWorkbench(connection, (event) => events.push(event));
    clients.push(client); workbenches.push(workbench); client.start();
    return { client, workbench, events, current: () => workbench.snapshot.workspaces[0]! };
  }
  return { desktop, requests, runs, append, accept, initial,
    holdAcceptance: () => { holdAcceptance = true; },
    holdHistory: (callback: (release: () => void) => void) => { holdHistory = callback; },
    switchComputer: () => { computer = 'host-two'; runs.clear(); broadcast(presence()); },
    disconnect: () => { for (const socket of wss.clients) socket.terminate(); },
    async close() { for (const workbench of workbenches) workbench.close(); for (const client of clients) client.close(); for (const socket of wss.clients) socket.terminate(); await new Promise<void>((resolve) => wss.close(() => resolve())); },
  };
}

test('desktop restores mobile history, waits for durable acceptance, and never supplies a stale session', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    assert.equal(d.current().writable, false);
    await assert.rejects(d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue' }), /Use on this device/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance(); let resolved = false;
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue on desktop' }).then(() => { resolved = true; });
    await until(() => f.requests.some((r) => r.kind === 'code'));
    const request = f.requests.find((r) => r.kind === 'code')!;
    assert.equal(resolved, false); assert.equal(request.resume, undefined); assert.equal(request.provider, undefined);
    assert.equal(request.mode, 'in-place'); assert.equal(request.queue, true); assert.equal(request.expectedBranch, 'main');
    assert.equal(f.requests.some((r) => r.kind === 'pull' && r.targetId === request.id), false);
    f.accept(request); await sending;
    f.append(String(request.id), { type: 'delta', text: 'Still working' });
    await until(() => d.current().messages.at(-1)?.text === 'Still working');
    f.disconnect(); f.append(String(request.id), { type: 'done', text: 'Finished while disconnected', sessionId: 'new-canonical-session' });
    await until(() => d.current().messages.at(-1)?.text === 'Finished while disconnected');
    assert.equal(d.current().writable, false);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
    const originalId = d.current().id;
    d.workbench.close(); d.client.close();
    const reopened = f.desktop(); await until(() => reopened.current()?.messages.at(-1)?.text === 'Finished while disconnected');
    assert.equal(reopened.current().id, originalId);
    assert.equal(f.requests.some((r) => r.kind === 'cancel'), false);
    f.switchComputer(); await until(() => !!reopened.current() && !reopened.current().historyLoading && reopened.current().id !== originalId);
    assert.equal(reopened.current().messages.length, 0);
  } finally { await f.close(); }
});

test('late history cannot rewind live output; approvals and queued cancellation target the original run', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Do the work' });
    const active = String(f.requests.find((r) => r.kind === 'code')!.id);
    f.append(active, { type: 'delta', text: 'First' });
    let release: (() => void) | undefined;
    f.holdHistory((value) => { release = value; });
    const loading = d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => !!release);
    f.append(active, { type: 'delta', text: ' and second' });
    await until(() => d.current().messages.at(-1)?.text === 'First and second');
    release!(); await loading;
    assert.equal(d.current().messages.at(-1)?.text, 'First and second');
    const approvalId = uuidv7();
    f.append(active, { type: 'approval_request', id: approvalId, toolName: 'Bash', toolInput: { command: 'build' } });
    await until(() => d.current().status === 'needs-approval');
    await d.workbench.call('approve', { workspaceId: d.current().id, approvalId, allow: true });
    assert.equal(f.requests.find((r) => r.kind === 'permission')?.targetId, active);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Then test' });
    const queued = f.requests.filter((r) => r.kind === 'code').at(-1)!;
    assert.equal(queued.afterRequestId, active);
    await until(() => d.current().queue.length === 1);
    await d.workbench.call('dropQueued', { workspaceId: d.current().id, promptId: queued.id });
    assert.equal(d.current().queue.length, 0);
    await d.workbench.call('stop', { workspaceId: d.current().id });
    await until(() => d.current().status === 'interrupted');
    assert.equal(f.requests.find((r) => r.kind === 'cancel')?.targetId, active);
  } finally { await f.close(); }
});

test('a lost acceptance never replays a prompt or clears it as successful', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    const sending = assert.rejects(d.workbench.call('send', { workspaceId: d.current().id, text: 'Uncertain request' }), /before confirmation/);
    await until(() => f.requests.some((r) => r.kind === 'code')); f.disconnect(); await sending;
    await until(() => d.client.presence?.readOnly === true && !d.current().historyLoading);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
    assert.equal(d.current().queue.length, 0);
  } finally { await f.close(); }
});

test('provider switching saves conversation settings and sends an explicit transcript handoff', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('settings', { workspaceId: d.current().id, provider: 'codex', model: 'gpt-fixture', effort: 'high', permissionMode: 'auto', runCommand: '' });
    const result = await d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue with Codex' }) as Snapshot;
    assert.ok(result.workspaces.length);
    const request = f.requests.find((r) => r.kind === 'code')!;
    assert.equal(request.provider, 'codex'); assert.equal(request.resume, undefined);
    assert.equal((request.handoff as { from: string }).from, 'claude');
    assert.match((request.handoff as { transcript: string }).transcript, /Saved answer from mobile/);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});
