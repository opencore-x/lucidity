// Headless integration test for the room client's ledger wiring (#314). The FSM transitions are
// unit-tested in flightRecorder.test.ts; this drives the REAL LucidRoomClient against a fake
// WebSocket to prove each socket event maps to the right ledger transition — the wiring that
// otherwise only shows up on a device. Runs under node:test via tsx: the client is now
// platform-agnostic (the file store + WebSocket are injected), so it loads without expo/RN.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  LucidRoomClient,
  makeMobileCodeRequest,
  collapseHeartbeats,
  type AskCallbacks,
  type RoomDiagEvent,
  type TurnRecord,
  type DeviceYield,
  setSharedRoomClient,
  roomWsUrl,
} from './roomClient';
import { preparePlanningComputer, thinkAboutDay } from './day-plan-thinking';
import type { FlightRecorderStore } from './flightRecorder';
import { codeConnectionDetails, CodeRequestSchema, HistoryPages, type WorkspaceCommand } from '@lucidity/shared';
import { createHash } from 'node:crypto';
import { recoverOrSendCode } from './savedCodeDelivery';
import type { OutboxItem } from './outbox';
import { outOfOrderDeltas, turnId } from '../../../packages/shared/test/codeReplayCases';
import { checkoutMessages, loadWorkspaceHistory } from './checkoutHistory';
import { pairedLanOwner } from '../modules/paired-lan/transport';
import { appliedLanGrant, type LanGrant } from './pairedLanGrant';

const NOOP: AskCallbacks = { onDelta: () => {}, onDone: () => {}, onError: () => {} };

test('Code indicators need current presence after each reconnect and hide evidence after an identity change', async t => {
  const scope = { accountId: 'account', deviceId: 'this-one', computerId: 'c1', protocol: 1 };
  const { client, socket } = await makeClient({ indicatorScope: scope });
  t.after(() => client.close());
  socket().open();
  const connection = (target = scope) => codeConnectionDetails(client.codeConnectionInput(target));
  assert.equal(connection()[0]?.value, 'Connected through relay');
  for (let attempt = 0; attempt < 20; attempt++) {
    client.reconnect();
    await tick();
    socket().onopen?.(); // The new relay socket opened, but it has yet to report presence.
    assert.equal(connection()[0]?.value, 'Reachability unknown');
    presence(socket(), true);
    assert.equal(connection()[0]?.value, 'Connected through relay');
  }
  client.codeReadRoutes.bind(scope);
  await client.codeReadRoutes.probe('lan', async () => ({ state: 'ready', value: {
    scope, expiresAt: Date.now() + 60_000, read: async () => assert.fail('observing must not issue reads'),
  } }));
  assert.equal(connection()[0]?.value, 'Verified on local network');
  assert.equal(connection({ ...scope, accountId: 'another-account' })[0]?.value, 'Reachability unknown');
  assert.equal(connection({ ...scope, computerId: 'another-computer' })[0]?.value, 'Reachability unknown');
  socket().drop(4401);
  assert.equal(connection()[0]?.value, 'Access needs verification');
  assert.equal(connection()[3]?.value, 'Access needs verification');
});

async function connectLanFixture(t: TestContext, granted?: () => LanGrant | undefined, cold = false) {
  const scope = { accountId: 'account', deviceId: 'this-one', computerId: 'c1', protocol: 1 };
  const trace: string[] = [];
  const config = {
    chatModel: 'fixture', codeModel: 'fixture', chatEffort: 'medium', codeEffort: 'medium',
    reflect: false, allowInPlace: true, briefingTime: '09:00', weeklyReview: false, weeklyReviewDay: 0,
    weeklyReviewTime: '09:00', delivery: 'stdout', machineName: 'Fixture', timezone: null,
    capabilities: { tasks: false, memory: false, connected: true },
    agentMode: 'off', apiUrl: '', chatPort: 0, shellCwd: '', vaultPath: '', notesPath: null,
    workspaceRoot: null, repos: [], repoRoots: [], hasOauthToken: false,
  };
  const snapshot = { workers: [], checkout: { repoId: 'repo', conversationId: 'main', revision: '4' } };
  const leased = { repoId: 'repo', revision: '4' };
  const lan = {
    grant: { id: 'fixture-lease', scope, read: { settings: true as const, history: leased }, expiresAt: Date.now() + 60_000 } as
      LanGrant | undefined,
    refused: false, changed: () => {},
    /** Native codes for a step that fails, and how often the phone looked the Mac up. */
    select: undefined as string | undefined, lookup: undefined as string | undefined,
    send: undefined as string | undefined, lookups: 0, held: undefined as Promise<void> | undefined,
    /** What the Mac answers a read with, in place of a reply. */
    status: undefined as number | undefined,
    /** Holds back the Mac's next reads, and names the Main conversation each one answers with. */
    answering: [] as { status?: number; conversation?: string; release?: Promise<void> }[],
  };
  const owner = pairedLanOwner({
    async select(...args) {
      assert.deepEqual(args, Object.values(scope));
      if (lan.select) throw Object.assign(new Error('the native module refused'), { code: lan.select });
      if (!lan.grant) throw Object.assign(new Error('nothing is enrolled'), { code: 'LAN_DENIED' });
      return { identityHandle: 'native-selection', hostname: 'fixture.local', port: 3771 };
    },
    addListener(_event, changed) { lan.changed = changed; return { remove() {} }; },
    async resolve() {
      lan.lookups++;
      await lan.held;
      if (lan.lookup) throw Object.assign(new Error('the lookup failed'), { code: lan.lookup });
      return ['192.168.4.2'];
    },
    async post(_id, _handle, _host, _port, _address, body) {
      if (lan.send) throw Object.assign(new Error('the connection failed'), { code: lan.send });
      const message = JSON.parse(body);
      if (message.kind === 'paired-lan-probe') {
        trace.push('probe');
        return { status: 200, body: JSON.stringify({ scope, leaseId: 'fixture-lease', expiresAt: Date.now() + 60_000 }) };
      }
      trace.push(message.request.kind);
      const { id: requestId, kind, command } = message.request;
      if (lan.refused) return { status: 403, body: '' };
      if (lan.status) return { status: lan.status, body: '' };
      const answer = lan.answering.shift();
      await answer?.release;
      if (answer?.status) return { status: answer.status, body: '' };
      if (kind === 'getConfig')
        return { status: 200, body: JSON.stringify({ kind: 'config', requestId, config: { ...config, oauthToken: 'fixture-only' } }) };
      if (lan.grant?.read.conversations) {
        if (kind === 'discoverWorkspaces') return { status: 200, body: JSON.stringify({ kind: 'workspaceDiscovery', requestId,
          workspaces: [{ repoId: 'repo', workerId: otherWorker, label: 'Worker', revision: '0' }] }) };
        const current = command.workerId === otherWorker && command.repoId === 'repo' ? workerReply()
          : command.checkout ? mainReply(command.repoId, command.repoId === 'repo' ? '4' : '5') : undefined;
        return current ? { status: 200, body: JSON.stringify({ kind: 'workspaces', requestId, snapshot: current }) }
          : { status: 409, body: '' };
      }
      // The Mac refuses anything outside the lease, as the daemon does.
      if (command.repoId !== leased.repoId || command.workerId || (command.revision ?? '4') !== leased.revision)
        return { status: 403, body: '' };
      return { status: 200, body: JSON.stringify({ kind: 'workspaces', requestId, snapshot: answer?.conversation
        ? { ...snapshot, checkout: { ...snapshot.checkout, conversationId: answer.conversation } } : snapshot }) };
    },
    cancel() {},
  }, granted ?? (() => lan.grant));
  const { client, socket } = await makeClient({ indicatorScope: scope, pairedLan: { accountId: scope.accountId, deviceId: scope.deviceId, owner } });
  t.after(() => client.close());
  if (!cold) socket().open();
  const history = { action: 'history', repoId: 'repo', checkout: true, revision: '4' } as const;
  return { client, socket: socket(), scope, config, snapshot, history, trace, lan };
}

const otherWorker = '01900000-0000-7000-8000-000000000001';
const workerReply = (state = 'ready') => ({ workers: [{
  workerId: otherWorker, repoId: 'repo', title: 'Worker', brief: '', workspaceId: 'workspace',
  conversationId: 'worker', state, createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z',
}] });
const mainReply = (repoId = 'repo', revision = '4') => ({ workers: [], checkout: { repoId, conversationId: 'main', revision } });
type LanFixture = Awaited<ReturnType<typeof connectLanFixture>>;

const uncovered: { name: string; command: Parameters<LucidRoomClient['workspaces']>[0]; reply: object; arrange?(f: LanFixture): void }[] = [
  { name: 'another conversation', command: { action: 'history', repoId: 'repo', workerId: otherWorker }, reply: workerReply() },
  { name: 'an archived worker', command: { action: 'history', repoId: 'repo', workerId: otherWorker }, reply: workerReply('archived') },
  { name: 'another repository', command: { action: 'history', repoId: 'second', checkout: true }, reply: mainReply('second') },
  { name: 'another revision', command: { action: 'history', repoId: 'repo', checkout: true, revision: '5' }, reply: mainReply('repo', '5') },
  { name: 'no lease yet', command: { action: 'history', repoId: 'repo', checkout: true }, reply: mainReply(),
    arrange: f => { f.lan.grant = undefined; } },
  { name: 'an expired lease', command: { action: 'history', repoId: 'repo', checkout: true }, reply: mainReply(),
    arrange: f => { f.lan.grant!.expiresAt = Date.now() - 1; } },
  { name: 'a lease for another computer', command: { action: 'history', repoId: 'repo', checkout: true }, reply: mainReply(),
    arrange: f => { f.lan.grant!.scope = { ...f.scope, computerId: 'c2' }; } },
];

/** Answer the read the client just put on the relay. */
function answer(socket: FakeSocket, sent: number, reply: object) {
  assert.equal(socket.sent.length, sent + 1, 'the read went to the relay');
  const outgoing = JSON.parse(socket.sent.at(-1)!);
  socket.message({ kind: 'workspaces', requestId: outgoing.id, snapshot: reply });
  return outgoing;
}

test('with the relay open, a read the lease does not cover is served by the relay', async t => {
  for (const { name, command, reply, arrange } of uncovered) {
    await t.test(name, async t => {
      const f = await connectLanFixture(t);
      arrange?.(f);
      const sent = f.socket.sent.length;
      const read = f.client.workspaces(command);
      read.catch(() => {});
      await tick();
      assert.deepEqual(answer(f.socket, sent, reply).command, command);
      assert.deepEqual(await read, reply);
      assert.deepEqual(f.trace, [], 'nothing outside the lease reaches the Mac over LAN');
    });
  }
  await t.test('Settings with no lease', async t => {
    const f = await connectLanFixture(t);
    f.lan.grant = undefined;
    const sent = f.socket.sent.length;
    const read = new Promise((resolve, reject) => f.client.getConfig(resolve, reject));
    await tick();
    assert.equal(f.socket.sent.length, sent + 1);
    const outgoing = JSON.parse(f.socket.sent.at(-1)!);
    assert.equal(outgoing.kind, 'getConfig');
    f.socket.message({ kind: 'config', requestId: outgoing.id, config: f.config });
    assert.deepEqual(await read, f.config);
    assert.deepEqual(f.trace, []);
  });
});

test('without the relay, a read the lease does not cover is refused and never reaches the Mac', async t => {
  for (const { name, command, arrange } of uncovered) {
    // Only history and Settings have an offline rule. An archived worker is the other-conversation case.
    if (name === 'an archived worker') continue;
    await t.test(name, async t => {
      const f = await connectLanFixture(t);
      f.socket.message({ ...f.client.getComputerPresence()!, daemonConnected: false, runtime: null });
      arrange?.(f);
      const sent = f.socket.sent.length;
      await assert.rejects(f.client.workspaces(command), /could not be verified|Could not verify the paired LAN read/i);
      assert.equal(f.socket.sent.length, sent);
      assert.deepEqual(f.trace.filter(kind => kind !== 'probe'), []);
    });
  }
});

test('a relay reply for a read outside the lease must still match what was asked', async t => {
  const cases = [
    ['another repository', { action: 'history', repoId: 'second', checkout: true }, mainReply('third')],
    ['another revision', { action: 'history', repoId: 'repo', checkout: true, revision: '5' }, mainReply('repo', '6')],
    ['another Worker', { action: 'history', repoId: 'repo', workerId: '01900000-0000-7000-8000-000000000002' }, workerReply()],
  ] as const;
  for (const [name, command, reply] of cases) {
    await t.test(name, async t => {
      const f = await connectLanFixture(t);
      const sent = f.socket.sent.length;
      const rejected = assert.rejects(f.client.workspaces(command), /did not match/);
      await tick();
      answer(f.socket, sent, reply);
      await rejected;
    });
  }
});

test('a relay read outside the lease outlives a lease rotation but not a change of target', async t => {
  const command = { action: 'history', repoId: 'second', checkout: true } as const;
  for (const change of ['lease rotation', 'another computer', 'background'] as const) {
    await t.test(change, async t => {
      const f = await connectLanFixture(t);
      const sent = f.socket.sent.length;
      const read = f.client.workspaces(command);
      const outcome = change === 'lease rotation'
        ? read.then(result => assert.deepEqual(result, mainReply('second')))
        : assert.rejects(read, /selection changed|computer changed/);
      await tick();
      const presence = f.client.getComputerPresence()!;
      if (change === 'lease rotation') f.lan.changed();
      else if (change === 'background') f.client.activity('background');
      else f.socket.message({ ...presence, computer: { ...presence.computer!, id: 'c2' } });
      if (change === 'lease rotation') answer(f.socket, sent, mainReply('second'));
      await outcome;
      assert.deepEqual(f.trace, []);
    });
  }
});

test('a refusal of a covered read stays final with the relay open', async t => {
  const f = await connectLanFixture(t);
  f.lan.refused = true;
  const sent = f.socket.sent.length;
  await assert.rejects(f.client.workspaces(f.history), /Could not verify the paired LAN read/);
  await assert.rejects(new Promise((resolve, reject) => f.client.getConfig(resolve, message => reject(new Error(message)))));
  assert.equal(f.socket.sent.length, sent);
});

/** Steps that fail before anything has been sent to the Mac. */
const beforeSending: [string, (f: LanFixture) => void][] = [
  ['a refused selection', f => { f.lan.select = 'LAN_DENIED'; }],
  ['a failed selection', f => { f.lan.select = 'LAN_FAILED'; }],
  // iOS answers a declined Local Network permission this way. Android refuses the selection.
  ['a failed lookup', f => { f.lan.lookup = 'LAN_FAILED'; }],
];

function answerConfig(f: LanFixture, sent: number) {
  assert.equal(f.socket.sent.length, sent + 1, 'the read went to the relay');
  const outgoing = JSON.parse(f.socket.sent.at(-1)!);
  assert.equal(outgoing.kind, 'getConfig');
  f.socket.message({ kind: 'config', requestId: outgoing.id, config: f.config });
}
const readConfig = (f: LanFixture) => new Promise((resolve, reject) => f.client.getConfig(resolve, message => reject(new Error(message))));
const goOffline = (f: LanFixture) => f.socket.message({ ...f.client.getComputerPresence()!, daemonConnected: false, runtime: null });

test('the relay serves a covered read when nothing could be sent to the Mac', async t => {
  for (const [name, fail] of beforeSending) {
    await t.test(name, async t => {
      const f = await connectLanFixture(t);
      fail(f);
      let sent = f.socket.sent.length;
      const read = f.client.workspaces(f.history);
      read.catch(() => {});
      await tick();
      answer(f.socket, sent, f.snapshot);
      assert.deepEqual(await read, f.snapshot);
      sent = f.socket.sent.length;
      const settings = readConfig(f);
      await tick();
      answerConfig(f, sent);
      assert.deepEqual(await settings, f.config);
      assert.deepEqual(f.trace, []);
    });
    await t.test(name + ', without the relay', async t => {
      const f = await connectLanFixture(t);
      goOffline(f);
      fail(f);
      const sent = f.socket.sent.length;
      await assert.rejects(f.client.workspaces(f.history));
      await assert.rejects(readConfig(f));
      assert.equal(f.socket.sent.length, sent);
      assert.deepEqual(f.trace, []);
    });
  }
});

test('a failed lookup is not repeated while the relay can serve', async t => {
  const f = await connectLanFixture(t);
  f.lan.lookup = 'LAN_FAILED';
  for (let read = 0; read < 3; read++) {
    const sent = f.socket.sent.length;
    const history = f.client.workspaces(f.history);
    history.catch(() => {});
    await tick();
    answer(f.socket, sent, f.snapshot);
    await history;
  }
  assert.equal(f.lan.lookups, 1);
  // Another network or a new lease looks again.
  f.lan.lookup = undefined;
  f.lan.changed();
  assert.deepEqual(await f.client.workspaces(f.history), f.snapshot);
  assert.deepEqual(f.trace, ['probe', 'workspaces']);
});

test('without the relay every read looks the Mac up again', async t => {
  const f = await connectLanFixture(t);
  f.lan.lookup = 'LAN_FAILED';
  goOffline(f);
  await assert.rejects(f.client.workspaces(f.history));
  f.lan.lookup = undefined;
  assert.deepEqual(await f.client.workspaces(f.history), f.snapshot);
});

test('a failure once the Mac was dialed stays final with the relay open', async t => {
  const failures: [string, (f: LanFixture) => void][] = [
    ['a lookup the platform denies, as for an expired certificate', f => { f.lan.lookup = 'LAN_DENIED'; }],
    ['a TLS or peer denial', f => { f.lan.send = 'LAN_DENIED'; }],
    ['a failure after connecting', f => { f.lan.send = 'LAN_FAILED'; }],
    ['a refusal from the Mac', f => { f.lan.refused = true; }],
  ];
  for (const [name, fail] of failures) {
    await t.test(name, async t => {
      const f = await connectLanFixture(t);
      fail(f);
      const sent = f.socket.sent.length;
      await assert.rejects(f.client.workspaces(f.history), /Could not verify the paired LAN read/);
      assert.equal(f.socket.sent.length, sent);
    });
  }
});

test('a withdrawal during a slow lookup stays final', async t => {
  const f = await connectLanFixture(t);
  let release!: () => void;
  f.lan.held = new Promise<void>(resolve => { release = resolve; });
  f.lan.lookup = 'LAN_FAILED';
  const sent = f.socket.sent.length;
  const rejected = assert.rejects(f.client.workspaces(f.history), /selection changed/);
  await tick();
  f.lan.grant = undefined;
  f.lan.changed();
  release();
  await rejected;
  assert.equal(f.socket.sent.length, sent);
});

test('a LAN history reply keeps the older-turns cursor, and older pages wait for the relay', async t => {
  const f = await connectLanFixture(t);
  Object.assign(f.snapshot, { nextBefore: 'older-run' });
  const head = await f.client.workspaces(f.history);
  assert.equal(head.nextBefore, 'older-run');
  assert.deepEqual(f.trace, ['probe', 'workspaces']);
  const sent = f.socket.sent.length;
  const older = { ...f.history, before: 'older-run' };
  const page = f.client.workspaces(older);
  await tick();
  assert.deepEqual(answer(f.socket, sent, mainReply()).command, older);
  await page;

  // Offline, the older page fails and the conversation is never shown as complete.
  goOffline(f);
  const pages = new HistoryPages();
  pages.update('main', head, command => f.client.workspaces(command), f.history, () => {}, () => true);
  assert.equal(pages.status('main'), 'ready');
  await pages.loadOlder('main');
  assert.equal(pages.status('main'), 'error');
});

test('a read of a leased conversation that moved on uses the relay, and is refused without it', async t => {
  const command = { action: 'history', repoId: 'repo', checkout: true } as const;
  await t.test('relay open', async t => {
    const f = await connectLanFixture(t);
    f.lan.status = 409;
    const sent = f.socket.sent.length;
    const read = f.client.workspaces(command);
    read.catch(() => {});
    await tick();
    answer(f.socket, sent, mainReply('repo', '5'));
    assert.deepEqual(await read, mainReply('repo', '5'));
    assert.deepEqual(f.trace, ['probe', 'workspaces']);
  });
  await t.test('without the relay', async t => {
    const f = await connectLanFixture(t);
    f.lan.status = 409;
    goOffline(f);
    const sent = f.socket.sent.length;
    await assert.rejects(f.client.workspaces(command));
    assert.equal(f.socket.sent.length, sent);
  });
});

test('a wide lease opens Main and Worktree chats and discovers current chats without the relay', async t => {
  const f = await connectLanFixture(t);
  f.lan.grant!.read = { conversations: true, settings: true };
  goOffline(f);
  const sent = f.socket.sent.length;
  assert.deepEqual(await f.client.workspaces(f.history), f.snapshot);
  assert.deepEqual(await f.client.workspaces({ action: 'history', repoId: 'repo', workerId: otherWorker }), workerReply());
  assert.deepEqual(await f.client.workspaces({ action: 'history', repoId: 'second', checkout: true }), mainReply('second', '5'));
  const id = '01900000-0000-7000-8000-000000000004';
  const discovery = { id, kind: 'discoverWorkspaces' } as const;
  assert.deepEqual(await f.client.readCode(discovery), { state: 'ready', value: { kind: 'workspaceDiscovery', requestId: id,
    workspaces: [{ repoId: 'repo', workerId: otherWorker, label: 'Worker', revision: '0' }] } });
  assert.deepEqual(f.trace, ['probe', 'workspaces', 'workspaces', 'workspaces', 'discoverWorkspaces']);
  f.lan.grant!.read = { settings: true, history: { repoId: 'repo', revision: '4' } };
  assert.equal((await f.client.readCode(discovery)).state, 'denied');
  assert.equal(f.trace.length, 5);
  assert.equal(f.socket.sent.length, sent);
});

test('a 409 from a removed Worktree leaves the wide lease and other offline chats available', async t => {
  const f = await connectLanFixture(t);
  const grant = f.lan.grant!;
  grant.read = { conversations: true, settings: true };
  goOffline(f);
  const sent = f.socket.sent.length;
  const missingWorker = '01900000-0000-7000-8000-000000000005';
  await assert.rejects(f.client.workspaces({ action: 'history', repoId: 'repo', workerId: missingWorker }));
  assert.equal(f.client.codeReadRoutes.directEvidence(f.scope)[0]?.state, 'verified');
  assert.equal(f.lan.grant, grant);
  assert.deepEqual(await f.client.workspaces(f.history), f.snapshot);
  assert.deepEqual(f.trace, ['probe', 'workspaces', 'workspaces']);
  assert.equal(f.socket.sent.length, sent);
});

/** A Main read the Mac has not answered yet, under an applied lease the test can renew. */
async function inFlight(t: TestContext, ...answers: { status?: number; conversation?: string }[]) {
  const f = await connectLanFixture(t, appliedLanGrant.get);
  const lease = (id: string, repoId = 'repo') => ({ id, scope: f.scope,
    read: { settings: true as const, history: { repoId, revision: '4' } }, expiresAt: Date.now() + 60_000 });
  const gates = answers.map(answer => {
    let release!: () => void;
    f.lan.answering.push({ ...answer, release: new Promise<void>(resolve => { release = resolve; }) });
    return release;
  });
  t.after(() => appliedLanGrant.withdraw());
  appliedLanGrant.set(lease('first'));
  const sent = f.socket.sent.length;
  const read = f.client.workspaces({ action: 'history', repoId: 'repo', checkout: true });
  read.catch(() => {});
  await tick();
  // The order the enrollment owner and the native module report a renewal in.
  const renew = (id: string, repoId?: string) => {
    appliedLanGrant.renewing();
    appliedLanGrant.replaced();
    f.lan.changed();
    appliedLanGrant.set(lease(id, repoId));
    f.lan.changed();
  };
  const reads = () => f.trace.filter(kind => kind === 'workspaces').length;
  return { ...f, read, sent, lease, renew, gates, reads };
}
const main = (conversationId: string) => ({ workers: [], checkout: { repoId: 'repo', conversationId, revision: '4' } });

test('a covered read in flight restarts once when the lease renews', async t => {
  await t.test('the old reply is discarded', async t => {
    const f = await inFlight(t, { conversation: 'old' }, { conversation: 'new' });
    f.renew('second');
    await tick();
    f.gates[0]!();
    f.gates[1]!();
    assert.deepEqual(await f.read, main('new'));
    assert.equal(f.reads(), 2);
    assert.equal(f.socket.sent.length, f.sent);
  });
  await t.test('a second renewal is final', async t => {
    const f = await inFlight(t, {}, {});
    f.renew('second');
    await tick();
    f.renew('third');
    await assert.rejects(f.read, /selection changed/);
    assert.equal(f.reads(), 2);
    assert.equal(f.socket.sent.length, f.sent);
  });
  await t.test('a withdrawal is final, even with a lease applied again', async t => {
    const f = await inFlight(t, {});
    appliedLanGrant.withdraw();
    appliedLanGrant.set(f.lease('second'));
    f.lan.changed();
    await assert.rejects(f.read, /selection changed/);
    assert.equal(f.reads(), 1);
    assert.equal(f.socket.sent.length, f.sent);
  });
  await t.test('a renewal that ends without a lease is final', async t => {
    const f = await inFlight(t, {});
    appliedLanGrant.renewing();
    f.lan.changed();
    await tick();
    appliedLanGrant.settled();
    await assert.rejects(f.read, /selection changed/);
    assert.equal(f.reads(), 1);
  });
  await t.test('a lease that no longer covers it leaves it to the relay', async t => {
    const f = await inFlight(t, {});
    f.renew('second', 'other');
    await tick();
    answer(f.socket, f.sent, main('relayed'));
    assert.deepEqual(await f.read, main('relayed'));
    assert.equal(f.reads(), 1);
  });
});

test('a 403 because the Mac already replaced the lease waits for the phone to apply it', async t => {
  await t.test('the read restarts on the new lease', async t => {
    const f = await inFlight(t, { status: 403 }, { conversation: 'new' });
    appliedLanGrant.renewing();
    f.gates[0]!();
    f.gates[1]!();
    await tick();
    f.renew('second');
    assert.deepEqual(await f.read, main('new'));
    assert.equal(f.reads(), 2);
    assert.equal(f.socket.sent.length, f.sent);
  });
  await t.test('a second 403 never reaches the relay', async t => {
    const f = await inFlight(t, { status: 403 }, { status: 403 });
    appliedLanGrant.renewing();
    f.gates[0]!();
    f.gates[1]!();
    await tick();
    f.renew('second');
    await assert.rejects(f.read, /Could not verify the paired LAN read/);
    assert.equal(f.reads(), 2);
    assert.equal(f.socket.sent.length, f.sent);
  });
  await t.test('a lease that no longer covers it keeps the denial', async t => {
    const f = await inFlight(t, { status: 403 });
    appliedLanGrant.renewing();
    f.gates[0]!();
    await tick();
    f.renew('second', 'other');
    await assert.rejects(f.read, /Could not verify the paired LAN read/);
    assert.equal(f.reads(), 1);
    assert.equal(f.socket.sent.length, f.sent);
  });
});

test('enabled fixture routes Settings and revisioned history, while opening a checkout stays on relay', async t => {
  const { client, socket, scope, config, snapshot, history, trace } = await connectLanFixture(t);
  const startingFrames = socket.sent.length;
  assert.deepEqual(await new Promise((resolve, reject) => client.getConfig(resolve, reject)), config);
  assert.deepEqual(await client.workspaces(history), snapshot);
  assert.equal(socket.sent.length, startingFrames);
  assert.deepEqual(trace, ['probe', 'getConfig', 'workspaces']);
  assert.equal(codeConnectionDetails(client.codeConnectionInput(scope))[0]?.value, 'Verified on local network');
  const opening = client.workspaces({ action: 'history', repoId: 'repo', checkout: true, open: true });
  const outgoing = JSON.parse(socket.sent.at(-1)!);
  assert.equal(outgoing.command.open, true);
  socket.message({ kind: 'workspaces', requestId: outgoing.id, snapshot });
  await opening;
  assert.deepEqual(trace, ['probe', 'getConfig', 'workspaces']);
});

test('a computer off the relay keeps its LAN binding for history and Settings reads', async t => {
  for (const after of ['a first read', 'no read yet'] as const) {
    await t.test(after, async t => {
      const { client, socket, config, snapshot, history, trace } = await connectLanFixture(t);
      if (after === 'a first read') assert.deepEqual(await client.workspaces(history), snapshot);
      socket.message({ ...client.getComputerPresence()!, daemonConnected: false, runtime: null });
      const sent = socket.sent.length;
      assert.deepEqual(await client.workspaces(history), snapshot);
      assert.deepEqual(await new Promise((resolve, reject) => client.getConfig(resolve, reject)), config);
      assert.equal(trace.filter(kind => kind !== 'probe').length, after === 'a first read' ? 3 : 2);
      assert.equal(socket.sent.length, sent, 'nothing is asked of the relay');
      assert.equal(client.readsOnLanOnly(), true);
    });
  }
});

test('restored scope can read before relay presence and rejects an unpairing or expired clock', async t => {
  const f = await connectLanFixture(t, undefined, true);
  let valid = true;
  f.lan.grant!.current = () => valid;
  assert.equal(f.client.readsOnLanOnly(), false);
  assert.equal(f.client.restorePairedLanReads({ ...f.scope, accountId: 'other' }), false);
  assert.equal(f.client.restorePairedLanReads(f.scope), true);
  assert.equal(f.client.readsOnLanOnly(), true);
  assert.deepEqual(await f.client.workspaces(f.history), f.snapshot);
  assert.deepEqual(await new Promise((resolve, reject) => f.client.getConfig(resolve, reject)), f.config);
  const reads = f.trace.length;
  valid = false;
  assert.equal(f.client.readsOnLanOnly(), false);
  await assert.rejects(f.client.workspaces(f.history));
  assert.equal(f.trace.length, reads);
  f.socket.message({ type: 'presence', daemonConnected: false, runtime: null, computer: null });
  assert.equal(f.client.restorePairedLanReads(f.scope), false);
});

test('a computer off the relay is unbound at once by any change of target', async t => {
  for (const change of ['no computer', 'another computer', 'another protocol', 'another account or device'] as const) {
    await t.test(change, async t => {
      const { client, socket, snapshot, history, trace } = await connectLanFixture(t);
      const online = client.getComputerPresence()!;
      const offline = { ...online, daemonConnected: false, runtime: null };
      assert.equal(client.readsOnLanOnly(), false);
      socket.message(offline);
      assert.deepEqual(await client.workspaces(history), snapshot);
      const reads = trace.length;
      // The hook replaces the client when the account or device changes.
      if (change === 'another account or device') client.close();
      else if (change === 'no computer') socket.message({ ...offline, computer: null });
      else if (change === 'another computer') socket.message({ ...offline, computer: { ...online.computer, id: 'c2' } });
      else socket.message({ ...online, runtime: { ...online.runtime, protocol: 2 } });
      await assert.rejects(client.workspaces(history));
      assert.equal(trace.length, reads, 'the old binding reads nothing more');
      // Presence naming the old computer again, without a runtime, does not bring it back.
      if (change === 'no computer' || change === 'another computer') {
        socket.message(offline);
        assert.equal(client.readsOnLanOnly(), false);
        await assert.rejects(client.workspaces(history));
        assert.equal(trace.length, reads);
      }
    });
  }
});

test('Code diagnostics reflect real mobile LAN evidence after relay and pairing changes', async t => {
  for (const scenario of ['socket drop', 'offline presence', 'permission refusal', 'computer change'] as const) {
    await t.test(scenario, async t => {
      const { client, socket, scope, snapshot, history, trace } = await connectLanFixture(t);
      const before = socket.sent.length;
      assert.deepEqual(await client.workspaces(history), snapshot);
      const active = client.getComputerPresence()!;
      assert.equal(active.computer?.id, scope.computerId);
      assert.equal(active.runtime?.protocol, scope.protocol);
      const connection = () => client.codeConnectionInput(scope);
      const verified = connection().direct?.[0];
      assert.equal(verified?.state, 'verified');
      assert.equal(verified?.route, 'lan');
      const until = verified?.verifiedUntil;
      assert.ok(until && until > Date.now());

      if (scenario === 'socket drop') {
        socket.drop();
        const input = connection();
        assert.equal(input.relay, 'reconnecting');
        assert.equal(input.presenceFresh, false);
        assert.deepEqual(input.direct, [verified]);
        assert.equal(codeConnectionDetails(input, until - 1)[0]?.value, 'Verified on local network');
        assert.equal(codeConnectionDetails(input, until)[0]?.value, 'Last local check is stale');
      } else if (scenario === 'offline presence') {
        socket.message({ ...active, daemonConnected: false, runtime: null });
        const input = connection();
        assert.equal(input.relay, 'connected');
        assert.equal(input.presenceFresh, true);
        assert.equal(input.presence?.computer?.id, scope.computerId);
        assert.equal(input.presence?.runtime, null);
        // Only the Mac left the relay, so the local check still stands until it goes stale.
        assert.deepEqual(input.direct, [verified]);
        assert.equal(codeConnectionDetails(input, until - 1)[0]?.value, 'Verified on local network');
        assert.equal(codeConnectionDetails(input, until)[0]?.value, 'Last local check is stale');
      } else if (scenario === 'permission refusal') {
        socket.drop(4403);
        assert.equal(connection().identity, 'revoked');
        assert.equal(codeConnectionDetails(connection())[0]?.value, 'Access needs verification');
      } else {
        socket.message({ ...active, computer: { ...active.computer, id: 'another-computer' } });
        assert.equal(connection().identity, 'unknown');
        assert.equal(codeConnectionDetails(connection())[0]?.value, 'Reachability unknown');
      }
      if (scenario !== 'socket drop' && scenario !== 'offline presence') {
        assert.deepEqual(client.codeReadRoutes.directEvidence(scope), []);
        assert.equal(connection().direct?.length ?? 0, 0);
      }
      assert.equal(codeConnectionDetails(connection())[3]?.value,
        scenario === 'permission refusal' ? 'Access needs verification' : 'Send access unconfirmed');
      assert.deepEqual(trace, ['probe', 'workspaces'], 'render evidence does not dial again');
      assert.equal(socket.sent.length, before, 'render evidence does not issue relay reads');
    });
  }
});

test('mobile LAN history fallback verifies the requested scope on the relay reply', async t => {
  let identityHandle = 'native-selection';
  let dials = 0;
  let history: { repoId: string; revision: string; workerId?: string } | undefined;
  const owner = pairedLanOwner({
    async select() { return { identityHandle, hostname: 'fixture.local', port: 3771 }; },
    addListener: () => ({ remove() {} }),
    async resolve() { return ['127.0.0.1']; },
    async post() {
      dials++;
      throw Object.assign(new Error('TCP connection refused'), { code: 'LAN_UNREACHABLE' });
    },
    cancel() {},
  }, () => ({ id: 'fixture-lease', scope: { accountId: 'account', deviceId: 'this-one', computerId: 'c1', protocol: 1 },
    read: { settings: true, history }, expiresAt: Date.now() + 60_000 }));
  const { client, socket } = await makeClient({ pairedLan: { accountId: 'account', deviceId: 'this-one', owner } });
  t.after(() => client.close());
  socket().open();

  const checkout = { repoId: 'repo', conversationId: 'main', revision: '4' };
  const worker = {
    workerId: '01900000-0000-7000-8000-000000000001', repoId: 'repo', title: 'Worker', brief: '',
    workspaceId: 'workspace', conversationId: 'worker', state: 'ready' as const,
    createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z',
  };
  const mainCommand = { action: 'history', repoId: checkout.repoId, checkout: true, revision: '4' } as const;
  const workerCommand = { action: 'history', repoId: worker.repoId, workerId: worker.workerId, revision: '0' } as const;
  const mainSnapshot = { checkout, workers: [] };
  const workerSnapshot = { workers: [worker] };
  const wrongRevision = { workers: [], checkout: { ...checkout, revision: '5' } };
  const cases: {
    name: string; command: WorkspaceCommand; snapshot: unknown; error?: RegExp; cursor?: boolean; rotate?: boolean;
  }[] = [
    { name: 'matching Main', command: mainCommand, snapshot: mainSnapshot },
    { name: 'matching unpinned Main', command: { action: 'history', repoId: 'repo', checkout: true }, snapshot: mainSnapshot },
    { name: 'matching worker', command: workerCommand, snapshot: workerSnapshot },
    { name: 'wrong Main revision', command: mainCommand, snapshot: wrongRevision, error: /did not match/ },
    { name: 'wrong Main repo', command: mainCommand, snapshot: { workers: [], checkout: { ...checkout, repoId: 'other' } }, error: /did not match/ },
    { name: 'wrong worker', command: workerCommand,
      snapshot: { workers: [{ ...worker, workerId: '01900000-0000-7000-8000-000000000002' }] }, error: /did not match/ },
    { name: 'wrong worker repo', command: workerCommand, snapshot: { workers: [{ ...worker, repoId: 'other' }] }, error: /did not match/ },
    { name: 'worker projection for Main', command: mainCommand, snapshot: workerSnapshot, error: /did not match/ },
    { name: 'Main projection for worker', command: workerCommand, snapshot: mainSnapshot, error: /did not match/ },
    { name: 'archived worker', command: workerCommand, snapshot: { workers: [{ ...worker, state: 'archived' }] }, error: /did not match/ },
    { name: 'invalid history projection', command: mainCommand, snapshot: { checkout }, error: /did not match/ },
    { name: 'cursor bypasses the scoped route', command: { ...mainCommand, before: 'older' },
      snapshot: { ...mainSnapshot, nextBefore: 'next' }, cursor: true },
    { name: 'native selection replaced while relay is pending', command: mainCommand, snapshot: mainSnapshot,
      error: /selection changed/, rotate: true },
  ];
  for (const { name, command, snapshot, error, cursor, rotate } of cases) {
    await t.test(name, async () => {
      const before = socket().sent.length;
      const beforeDial = dials;
      // The lease names exactly what is read, so the unreachable peer is tried first.
      history = { repoId: command.repoId!, revision: command.revision ?? '4',
        ...(command.workerId ? { workerId: command.workerId } : {}) };
      const read = client.workspaces(command);
      const outcome = error ? assert.rejects(read, error) : read.then(result => assert.deepEqual(result, snapshot));
      await tick();
      assert.equal(socket().sent.length, before + 1);
      const outbound = JSON.parse(socket().sent.at(-1)!);
      assert.equal(outbound.kind, 'workspaces');
      assert.deepEqual(outbound.command, command);
      if (rotate) identityHandle = 'replacement';
      socket().message({ kind: 'workspaces', requestId: outbound.id, snapshot });
      await outcome;
      assert.equal(socket().sent.length, before + 1);
      assert.equal(dials - beforeDial, cursor ? 0 : 1);
    });
  }
});

test('tagged Code turns carry the original source and workspace revision, and require reply support', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const before = socket().sent.length;
  const reply: import('./codeMessageReply').CodeReplyDraft = {
    scope: { account: 'account', computer: 'c1', repoId: 'repo', revision: '6' },
    role: 'assistant', messageId: 'original:reply', excerpt: 'An earlier answer',
    source: { version: 1, conversationId: 'main', kind: 'reply', messageId: 'original', revision: 'b'.repeat(64) },
  };
  const rejected = new Promise<string>(resolve =>
    client.code('repo', 'Explain this', { ...NOOP, onError: resolve }, undefined, 'in-place',
      undefined, undefined, undefined, undefined, undefined, undefined, reply));
  assert.match(await rejected, /update Lucidity/);
  assert.equal(socket().sent.length, before, 'a tagged reply never falls through as a plain prompt');

  const presence = client.getComputerPresence()!;
  socket().message({ ...presence, runtime: { ...presence.runtime, features: [...presence.runtime!.features, 'message-replies'] } });
  client.code('repo', 'Explain this', NOOP, undefined, 'in-place', undefined, undefined, undefined, undefined, undefined, undefined, reply);
  const main = JSON.parse(socket().sent.at(-1)!);
  assert.deepEqual(main.replyTo, reply.source);
  assert.equal(main.expectedConversationRevision, '6');
  assert.equal(main.prompt, 'Explain this');
  assert.equal(main.queue, true);
  const workerId = '01900000-0000-7000-8000-000000000001';
  const workerReply = { ...reply, scope: { ...reply.scope, workerId, revision: '0' } };
  client.code('repo', 'Explain this', NOOP, undefined, undefined, undefined, undefined, workerId, undefined, undefined, undefined, workerReply);
  const worker = JSON.parse(socket().sent.at(-1)!);
  assert.equal(worker.workerId, workerId);
  assert.deepEqual(worker.replyTo, reply.source);
  assert.equal(worker.expectedConversationRevision, '0');
});

test('offline presence settles model reads without interrupting or replaying an agent turn', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  let interrupted = false;
  client.ask('Keep working', { ...NOOP, onInterrupted: () => { interrupted = true; } });
  const settings = assert.rejects(
    client.workspaces({ action: 'model-settings', repoId: 'repo', checkout: true, provider: 'claude' }),
    /load conversation model settings/,
  );
  const models = assert.rejects(client.listModels('claude'), /load available models/);
  presence(socket(), false);
  await Promise.all([settings, models]);
  assert.equal(client.snapshot().pending, 1, 'only the actual turn can still recover');
  assert.equal(interrupted, false);
  presence(socket(), true);
  const discovered = client.listModels('claude');
  const request = JSON.parse(socket().sent.at(-1)!);
  socket().message({ kind: 'models', requestId: request.id, provider: 'claude', models: [] });
  assert.deepEqual(await discovered, []);
  assert.equal(socket().sent.filter(message => JSON.parse(message).kind === 'models').length, 2, 'only the explicit reload sends again');
  assert.equal(socket().sent.some(message => JSON.parse(message).kind === 'pull'), false);
});

test('model catalog timeout reports a model read failure and leaves no recoverable reply', async t => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 10 });
  t.after(() => client.close()); socket().open();
  await assert.rejects(client.listModels('codex'), { message: 'Couldn’t load available models.' });
  assert.equal(client.snapshot().pending, 0);
});

test('a dropped model save reports an unconfirmed settings change', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const saving = assert.rejects(client.workspaces({ action: 'save-model-settings', repoId: 'repo',
    checkout: true, provider: 'codex', modelPreferences: { provider: 'codex', model: 'default', effort: 'high' } }),
  /confirm your model settings were saved/);
  socket().drop();
  await saving;
  assert.equal(client.snapshot().pending, 0);
});

test('provider accounts validate replies and block observer mutations', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, readOnly: true, runtime: { ...current.runtime, features: [...current.runtime!.features, 'provider-accounts'] } });
  const pending = client.providerAccounts({ action: 'list' });
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'provider-accounts');
  const accounts = { revision: 0, accounts: [], logins: [], routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] } };
  socket().message({ requestId: sent.id, kind: 'provider-accounts', accounts: { ...accounts, secret: 'host-only' } });
  assert.deepEqual(await pending, accounts);
  const before = socket().sent.length;
  await assert.rejects(client.providerAccounts({ action: 'add', provider: 'codex', label: 'Work' }));
  assert.equal(socket().sent.length, before);
  const invalid = client.providerAccounts({ action: 'list' });
  socket().message({ requestId: JSON.parse(socket().sent.at(-1)!).id, kind: 'provider-accounts', accounts: {} });
  await assert.rejects(invalid, /Update Lucidity/);
});

test('workspace shell operations read passively and send one revision-bound mutation from a controller', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const current = client.getComputerPresence()!;
  const runtime = { ...current.runtime, features: [...current.runtime!.features, 'workspace-io', 'shell-commands', 'shell-receipts'] };
  const scope = { repoId: 'repo', checkout: true };
  const operation = { action: 'shellStart', id: '01900000-0000-7000-8000-000000000001', command: 'git status', expectedRevision: '4' } as const;
  socket().message({ ...current, runtime, readOnly: true });
  const listing = client.workspaceIO({ ...scope, operation: { action: 'shellList' } });
  const read = JSON.parse(socket().sent.at(-1)!);
  assert.equal(read.kind, 'workspace-io');
  socket().message({ requestId: read.id, kind: 'workspace-io', result: [] });
  assert.deepEqual(await listing, []);
  const before = socket().sent.length;
  await assert.rejects(client.workspaceIO({ ...scope, operation }), /Another device is in control/);
  assert.equal(socket().sent.length, before);

  socket().message({ ...current, runtime, readOnly: false, automaticControl: 1, controlRevision: 3 });
  const start = client.workspaceIO({ ...scope, operation });
  const frame = JSON.parse(socket().sent.at(-1)!);
  assert.equal(frame.type, 'client_command');
  assert.equal(frame.revision, 3);
  assert.equal(frame.request.kind, 'workspace-io');
  assert.deepEqual(frame.request.command, { ...scope, operation });
  socket().message({ requestId: frame.request.id, kind: 'workspace-io', result: { id: operation.id } });
  assert.deepEqual(await start, { id: operation.id });
  const stop = client.workspaceIO({ ...scope, operation: { action: 'shellStop', id: operation.id } });
  const stopping = JSON.parse(socket().sent.at(-1)!);
  assert.deepEqual(stopping.request.command.operation, { action: 'shellStop', id: operation.id });
  socket().message({ requestId: stopping.request.id, kind: 'workspace-io', result: null });
  assert.equal(await stop, null);
  const lost = client.workspaceIO({ ...scope, operation: { ...operation, id: '01900000-0000-7000-8000-000000000002' } });
  const interrupted = assert.rejects(lost);
  socket().drop();
  await interrupted;
  assert.equal(client.snapshot().pending, 0, 'shell recovery does not leave an agent history pull pending');
});

test('recall transports source availability and rejects malformed results', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, runtime: { ...current.runtime, features: [...current.runtime!.features, 'recall'] } });
  const pending = client.recall({ action: 'read', id: 'original', revision: 'old' });
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'recall');
  const result = { status: 'changed', message: 'Search again.' };
  socket().message({ requestId: sent.id, kind: 'recall', result });
  assert.deepEqual(await pending, result);
  const invalid = client.recall({ action: 'read', id: 'original', revision: 'old' });
  const next = JSON.parse(socket().sent.at(-1)!);
  socket().message({ requestId: next.id, kind: 'recall', result: { status: 'available' } });
  await assert.rejects(invalid, /invalid recall/i);
});

test('the AI handshake carries the same immutable release identity used by update enrollment', () => {
  const url = new URL(roomWsUrl('https://example.com/', 'iphone', 'ios-build-42'));
  assert.equal(url.protocol, 'wss:');
  assert.equal(url.searchParams.get('device'), 'iphone');
  assert.equal(url.searchParams.get('control'), 'automatic');
  assert.equal(url.searchParams.get('features'), 'expanded');
  assert.equal(url.searchParams.get('release'), 'ios-build-42');
  assert.equal(new URL(roomWsUrl('https://example.com', 'dev', null)).searchParams.has('release'), false);
});

test('automatic activity preserves the socket, refreshes passively and sends the first action once', async t => {
  const yields: unknown[] = [];
  const { client, socket, sockets } = await makeClient({ onYield: value => yields.push(value) });
  t.after(() => client.close()); socket().open();
  const initial = client.getComputerPresence()!;
  const features = [...Array.from({ length: 256 }, (_, i) => `future-${i}`), ...initial.runtime!.features];
  const current = { ...initial, runtime: { ...initial.runtime!, features } };
  socket().message({ ...current, automaticControl: 1, controlRevision: 2, deviceId: 'phone', controllerId: 'mac', readOnly: false });
  assert.deepEqual(client.getComputerPresence()?.runtime?.features, features);
  assert.deepEqual(JSON.parse(socket().sent.at(-1)!), { type: 'client_activity', state: 'foreground' });
  const list = client.workspaces({ action: 'list' });
  const read = JSON.parse(socket().sent.at(-1)!);
  assert.equal(read.kind, 'workspaces'); assert.equal(read.type, undefined);
  client.activity('input');
  await client.useHereForSend(new AbortController().signal);
  socket().message({ ...current, automaticControl: 1, controlRevision: 3, deviceId: 'phone', controllerId: 'phone', readOnly: false });
  socket().message({ kind: 'workspaces', requestId: read.id, snapshot: { workers: [], operations: [] } });
  assert.deepEqual((await list).workers, []);
  const requestId = client.ask('Hello', NOOP);
  const send = JSON.parse(socket().sent.at(-1)!);
  assert.equal(send.type, 'client_command'); assert.equal(send.computerId, current.computer!.id);
  assert.equal(send.request.id, requestId); assert.equal(send.revision, 3);
  client.noteBackground(); client.resumeForeground();
  assert.equal(sockets.length, 1); assert.equal(yields.at(-1), null);
  assert.equal(socket().sent.filter(frame => JSON.parse(frame).request?.id === requestId).length, 1);
});

test('an observing iPhone gets desktop navigation in a single list and ignores other computers’ pushes', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, automaticControl: 1, controlRevision: 3, readOnly: true });
  const pushes: string[][] = [];
  client.subscribeWorkspaces(snapshot => pushes.push(snapshot.desktopOpenRepos!));
  const start = socket().sent.length;
  const listing = client.workspaces({ action: 'list' });
  const [request] = socket().sent.slice(start).map(text => JSON.parse(text));
  assert.deepEqual(request.command, { action: 'list' });
  assert.equal(request.type, undefined);
  const snapshot = { workers: [], scope: { repoIds: ['open', 'catalog'], revision: 1 }, desktopOpenRepos: ['open'] };
  socket().message({ kind: 'workspaces', requestId: request.id, snapshot });
  assert.deepEqual((await listing).desktopOpenRepos, ['open']);
  const update = { ...snapshot, scope: { ...snapshot.scope, revision: 2 }, desktopOpenRepos: [] };
  socket().message({ kind: 'workspace-update', computerId: 'other', snapshot: update });
  socket().message({ kind: 'workspace-update', computerId: current.computer!.id, snapshot: update });
  assert.deepEqual(pushes, [[]]);
  assert.equal(socket().sent.length, start + 1);
});

test('remote Code receipts target their history and live replay does not lose intervening text', async t => {
  const observed: unknown[] = [];
  const { client, socket } = await makeClient({ onObservedEvent: (event, seq, scope) => observed.push({ event, scope }) });
  t.after(() => client.close()); socket().open();
  const scopes: unknown[] = [];
  const stop = client.subscribeCodeHistory(scope => scopes.push(scope));
  const requestId = '01900000-0000-7000-8000-000000000077';
  const scope = { kind: 'code', repoId: 'repo', workerId: 'worker', mode: 'worktree' };
  socket().message({ type: 'accepted', requestId, scope, seq: 1 });
  socket().message({ type: 'delta', requestId, text: 'Between receipt and history', seq: 2 });
  assert.deepEqual(scopes, [scope]);
  assert.deepEqual((observed.at(-1) as { scope: unknown }).scope, scope);
  const text: string[] = [];
  client.pull(requestId, 1, { ...NOOP, onDelta: value => text.push(value) });
  socket().message({ type: 'delta', requestId, text: 'Between receipt and history', seq: 2 });
  socket().message({ type: 'delta', requestId, text: ' live', seq: 3 });
  socket().message({ type: 'done', requestId, text: 'Finished', seq: 4 });
  assert.deepEqual(text, ['Between receipt and history', ' live']);
  assert.deepEqual(scopes, [scope], 'a subscribed turn does not need another history fetch'); stop();
});

test('an observing phone loads current messages and queue before slow history, then streams without taking control', async t => {
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  socket().open();
  socket().message({ ...client.getComputerPresence(), automaticControl: 1, controlRevision: 2,
    deviceId: 'phone', controllerId: 'mac', readOnly: false });
  const runningId = '01900000-0000-7000-8000-000000000077';
  const queuedId = '01900000-0000-7000-8000-000000000078';
  let messages: ReturnType<typeof checkoutMessages> = [];
  const deltas: string[] = [];
  const loading = loadWorkspaceHistory(command => client.workspaces(command),
    { action: 'history', checkout: true, repoId: 'repo', open: true }, undefined, page => {
      messages = checkoutMessages(page, messages, { computerId: 'mac', revision: '0' }, 'mac');
      for (const message of messages) {
        if (message.role === 'lucid' && message.state === 'streaming' && !client.hasSubscription(message.requestId!))
          client.pull(message.requestId!, message.lastSeq ?? 0, { ...NOOP, onDelta: delta => deltas.push(delta) });
      }
    });
  const historyRequest = JSON.parse(socket().sent.at(-1)!);
  assert.equal(historyRequest.type, undefined, 'history reads do not claim control');
  socket().message({ kind: 'workspaces', requestId: historyRequest.id, snapshot: { workers: [],
    checkout: { repoId: 'repo', conversationId: 'main', revision: '0' }, nextBefore: 'older', runs: [
      { requestId: runningId, prompt: 'From desktop', terminated: false, frames: [
        { type: 'queue_state', state: 'running', seq: 1 }, { type: 'delta', text: 'Working', seq: 2 },
      ] },
      { requestId: queuedId, prompt: 'Desktop follow-up', terminated: false, frames: [{ type: 'queue_state', state: 'queued', seq: 1 }] },
    ] } });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(messages.filter(m => m.role === 'user').map(m => m.text), ['From desktop', 'Desktop follow-up']);
  assert.equal(messages.at(-1)?.state, 'queued');
  assert.equal(client.hasSubscription(runningId), true);
  socket().message({ requestId: runningId, type: 'delta', seq: 3, text: ' live' });
  assert.deepEqual(deltas, [' live']);
  const older = socket().sent.map(frame => JSON.parse(frame)).find(frame => frame.command?.before === 'older');
  assert.ok(older);
  socket().message({ requestId: older.id, type: 'error', message: 'Older page unavailable' });
  await assert.rejects(loading, /Older page unavailable/);
  assert.equal(messages.at(-1)?.state, 'queued');
  assert.equal(sockets.length, 1);
  assert.equal(socket().sent.some(frame => JSON.parse(frame).type === 'client_command'), false);
});

test('device metadata is encoded and a rename does not interrupt the current socket', async t => {
  const url = new URL(roomWsUrl('https://example.com', 'stable-id', null, { name: 'My iPad & keyboard', kind: 'tablet' }));
  assert.equal(url.searchParams.get('device'), 'stable-id');
  assert.equal(url.searchParams.get('deviceName'), 'My iPad & keyboard');
  assert.equal(url.searchParams.get('deviceKind'), 'tablet');
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const original = socket();
  socket().message({ ...client.getComputerPresence(), devices: [] });
  client.setDeviceProfile({ name: 'Travel iPad', kind: 'tablet' });
  assert.equal(socket(), original);
  assert.deepEqual(JSON.parse(original.sent.at(-1)!), { type: 'client_hello', name: 'Travel iPad', kind: 'tablet' });
});

test('attachment delivery validates paths and deduplicates replayed frames', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const received: unknown[] = [];
  const id = client.ask('show it', { ...NOOP, onArtifact: (artifact) => received.push(artifact) });
  const artifact = { id: 'a'.repeat(64), path: 'Artifacts/Screen.png', name: 'Screen.png', size: 3, mediaType: 'image/png' };
  socket().message({ type: 'artifact', requestId: id, seq: 1, artifact });
  socket().message({ type: 'artifact', requestId: id, seq: 1, artifact });
  socket().message({ type: 'artifact', requestId: id, seq: 2, artifact: { ...artifact, path: '../outside' } });
  socket().message({ type: 'done', requestId: id, seq: 3, text: 'Attached.' });
  assert.deepEqual(received, [artifact]);
});

test('code sends documents alongside images without constructing an empty image', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const file = { name: 'report.pdf', mediaType: 'application/pdf', dataBase64: 'cGRm' };
  client.code('repo', 'Read this', NOOP, undefined, 'in-place', undefined, [
    { mediaType: 'image/jpeg', dataBase64: '', file },
    { mediaType: 'image/jpeg', dataBase64: 'cGhvdG8=' },
  ]);
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.deepEqual(sent.files, [file]);
  assert.deepEqual(sent.images, [{ mediaType: 'image/jpeg', dataBase64: 'cGhvdG8=' }]);
});

test('an older computer never silently discards a document attachment', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, runtime: { ...current.runtime, features: current.runtime!.features.filter(f => f !== 'file-attachments') } });
  const before = socket().sent.length;
  let error = '';
  client.code('repo', 'Read this', { ...NOOP, onError: message => { error = message; } }, undefined, undefined, undefined, [
    { mediaType: 'image/jpeg', dataBase64: '', file: { name: 'report.pdf', mediaType: 'application/pdf', dataBase64: 'cGRm' } },
  ]);
  await tick();
  assert.equal(socket().sent.length, before);
  assert.match(error, /not sent/);
});

test('workspace creation is a metadata request and never starts a conductor or code turn', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const pending = client.workspaces({ action: 'create', repoId: 'repo', workerId: '01900000-0000-7000-8000-000000000099' });
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'workspaces');
  assert.equal(sent.command.action, 'create');
  socket().message({ requestId: sent.id, kind: 'workspaces', snapshot: { workers: [] } });
  assert.deepEqual(await pending, { workers: [] });
  assert.equal(socket().sent.some((raw) => ['conduct', 'code'].includes(JSON.parse(raw).kind)), false);
});

test('audio requests deliver validated transcripts and preserve errors without running Ask', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const transcripts: unknown[] = [];
  const errors: string[] = [];
  const audio = { format: 'm4a' as const, base64: 'YWJj' };
  const id = client.transcribe(
    audio,
    (value) => transcripts.push(value),
    (error) => errors.push(error)
  );
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'transcribe');
  assert.deepEqual(sent.audio, audio);
  const transcript = { text: 'Add a task.', modelId: 'parakeet-tdt-0.6b-v2', durationSeconds: 2 };
  socket().message({ requestId: id, kind: 'transcription', transcript });
  assert.deepEqual(transcripts, [transcript]);
  const second = client.transcribe(
    audio,
    () => assert.fail('malformed transcript'),
    (error) => errors.push(error)
  );
  socket().message({ requestId: second, kind: 'transcription', transcript: { text: 10 } });
  assert.match(errors[0]!, /invalid transcript/);
  assert.equal(
    socket().sent.some((frame) => JSON.parse(frame).kind === 'ask'),
    false
  );
});

test('audio capture fails clearly for offline computers and never enters an automatic outbox', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  presence(socket(), false);
  const errors: string[] = [];
  const before = socket().sent.length;
  client.transcribe(
    { format: 'wav', base64: 'YWJj' },
    () => assert.fail('offline'),
    (message) => errors.push(message)
  );
  await tick();
  assert.match(errors[0]!, /offline/);
  assert.equal(socket().sent.length, before);
  presence(socket(), true);
  assert.equal(socket().sent.length, before);
  const state = JSON.parse(
    socket().sent.find((frame) => JSON.parse(frame).kind === 'transcribe') ?? 'null'
  );
  assert.equal(state, null);
});
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A fake WebSocket the test drives by hand — open()/message()/drop() stand in for the network. */
class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((e: { code?: number }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.();
    presence(this, true);
  }
  message(obj: unknown): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  drop(code = 1006): void {
    this.onclose?.({ code });
  }
}

test('installation recognition uses a header on authenticated dials only', async () => {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const proof = 'a'.repeat(64);
  for (const token of ['test-token', null]) {
    const client = new LucidRoomClient({ url: 'ws://fixture/api/room?role=phone&device=public-id',
      getToken: async () => token, getInstallationProof: async () => proof,
      socketFactory: (url, options) => {
        calls.push({ url, headers: options?.headers });
        return new FakeSocket() as unknown as WebSocket;
      },
    });
    await client.connect();
    client.close();
  }
  assert.equal(calls[0]?.headers?.['X-Lucidity-Installation-Proof'], proof);
  assert.equal(calls[1]?.headers, undefined);
  assert.ok(calls.every(call => !call.url.includes(proof)));
});

/** An in-memory recorder store so persistence is observable without expo-file-system. */
function memStore() {
  const box: { saved: TurnRecord[] | null } = { saved: null };
  const store: FlightRecorderStore = {
    async load() {
      return box.saved;
    },
    async save(records) {
      box.saved = records;
    },
  };
  return { store, box };
}

async function makeClient(
  opts: {
    firstTokenTimeoutMs?: number;
    autoIncident?: boolean;
    lostGraceMs?: number;
    onAttentionBoard?: (boards: { label?: string; text: string }[], writtenAt: string) => void;
    onReposPush?: (repos: unknown[]) => void;
    onYield?: (outcome: DeviceYield | null) => void;
    onObservedEvent?: ConstructorParameters<typeof LucidRoomClient>[0]['onObservedEvent'];
    indicatorScope?: ConstructorParameters<typeof LucidRoomClient>[0]['indicatorScope'];
    pairedLan?: ConstructorParameters<typeof LucidRoomClient>[0]['pairedLan'];
  } = {}
) {
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  const { store, box } = memStore();
  const client = new LucidRoomClient({
    url: 'ws://test/api/room?role=phone&device=this-one',
    getToken: async () => 'tok',
    recorderStore: store,
    firstTokenTimeoutMs: opts.firstTokenTimeoutMs,
    autoIncident: opts.autoIncident,
    lostGraceMs: opts.lostGraceMs,
    onAttentionBoard: opts.onAttentionBoard,
    onReposPush: opts.onReposPush,
    onYield: opts.onYield,
    onObservedEvent: opts.onObservedEvent,
    indicatorScope: opts.indicatorScope,
    pairedLan: opts.pairedLan,
    socketFactory: (url) => {
      urls.push(url);
      const s = new FakeSocket();
      sockets.push(s);
      return s as unknown as WebSocket;
    },
  });
  await client.connect(); // awaits the token, then creates the first fake socket
  return { client, sockets, urls, box, socket: () => sockets[sockets.length - 1]! };
}

/** How many auto-filed incident frames the phone has put on the wire. */
function autoIncidents(socket: FakeSocket): Record<string, unknown>[] {
  return socket.sent
    .map((s) => JSON.parse(s) as Record<string, unknown>)
    .filter((m) => m.kind === 'incident' && String(m.reason ?? '').startsWith('auto:'));
}
const presence = (socket: FakeSocket, daemonConnected: boolean) =>
  socket.message({
    type: 'presence',
    daemonConnected,
    machine: 'Mac',
    computer: {
      id: 'c1',
      name: 'Mac',
      pairedAt: '2026-09-10T00:00:00.000Z',
      lastSeenAt: '2026-09-10T00:00:00.000Z',
    },
    runtime: {
      protocol: 1,
      features: [
        'turn-queue',
        'file-upload',
        'video-upload',
        'file-attachments',
        'workspaces',
        'project-plan',
        'day-plan',
        'queue-control',
        'ask',
        'code',
        'conduct',
        'getConfig',
        'getAutomations',
        'automation',
        'setConfig',
        'models',
        'commands',
        'steer',
        'permission',
        'pull',
        'incident',
        'voice-diag',
        'transcribe',
        'repos',
        'prs',
        'briefing',
        'attention',
        'clone',
      ],
      permissions: ['coding', 'clone'],
      defaults: { chat: 'claude', code: 'codex' },
      providers: {
        claude: { auth: 'authenticated', allowance: 'unknown' },
        codex: { auth: 'authenticated', allowance: 'unknown' },
      },
    },
  });

function turn(client: LucidRoomClient, id: string): TurnRecord | undefined {
  return client.getLedger().find((t) => t.requestId === id);
}

test('queued follow-ups leave the phone immediately and wait for a durable receipt', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20 });
  try {
    socket().open();
    const states: string[] = [];
    const first = client.code('repo', 'first', NOOP);
    const second = client.code(
      'repo',
      'second',
      { ...NOOP, onQueueState: (state) => states.push(state) },
      undefined,
      'in-place',
      'main',
      undefined,
      undefined,
      first
    );
    const sent = socket()
      .sent.map((s) => JSON.parse(s))
      .filter((r) => r.kind === 'code');
    assert.equal(sent.length, 2, 'no completion callback was needed to send the follow-up');
    assert.equal(sent[1].afterRequestId, first);
    assert.equal(sent[1].queue, true);
    assert.deepEqual(states, [], 'not presented as queued before the receipt');
    socket().message({ type: 'queue_state', requestId: first, state: 'running', seq: 1 });
    socket().message({ type: 'queue_state', requestId: second, state: 'queued', seq: 1 });
    await tick(50);
    assert.deepEqual(states, ['queued']);
    assert.equal(
      client.snapshot().lost,
      0,
      'waiting in the daemon queue is not a first-token timeout'
    );
    socket().message({ type: 'queue_state', requestId: second, state: 'running', seq: 2 });
    assert.deepEqual(states, ['queued', 'running']);
  } finally {
    client.close();
  }
});

test('queued controls identify the saved message and are acknowledged separately', async () => {
  const { client, socket } = await makeClient();
  try {
    socket().open();
    const active = client.ask('first', NOOP);
    let cancellation: unknown[] | undefined;
    const queued = client.ask(
      'second',
      {
        ...NOOP,
        onCancelled: (action, seq, at) => {
          cancellation = [action, seq, at];
        },
      },
      undefined,
      undefined,
      active
    );
    const control = client.controlQueued(queued, 'steer', active);
    const wire = JSON.parse(socket().sent.at(-1)!);
    assert.equal(wire.targetId, queued);
    assert.equal(wire.activeId, active);
    socket().message({ type: 'cancelled', requestId: queued, queueAction: 'steer', seq: 2, at: 25 });
    socket().message({ kind: 'control', requestId: wire.id, accepted: true });
    await control;
    assert.deepEqual(cancellation, ['steer', 2, 25]);
  } finally {
    client.close();
  }
});

test('a paused queue reaches the message, and Resume reports refusal, a lost socket and no socket', async () => {
  const { client, socket } = await makeClient();
  try {
    socket().open();
    let held: unknown;
    const queued = client.ask('later', { ...NOOP, onQueueState: (_state, _seq, next) => { held = next; } });
    socket().message({ type: 'queue_state', requestId: queued, state: 'queued', paused: true, waiting: 'connection', message: 'Not sent.', seq: 1 });
    assert.deepEqual(held, { blockedBy: undefined, message: 'Not sent.', paused: true, waiting: true });

    socket().message({ type: 'queue_state', requestId: queued, state: 'queued', separateTurn: 'scheduled-task', seq: 2 });
    assert.equal((held as { separateTurn?: string }).separateTurn, 'scheduled-task');

    const accepted = client.controlQueued(queued, 'resume');
    const wire = JSON.parse(socket().sent.at(-1)!);
    assert.deepEqual([wire.kind, wire.action, wire.targetId], ['queue-control', 'resume', queued]);
    socket().message({ kind: 'control', requestId: wire.id, accepted: true });
    await accepted;

    const refused = client.controlQueued(queued, 'resume');
    socket().message({ type: 'error', requestId: JSON.parse(socket().sent.at(-1)!).id, code: 'computer_offline', message: 'Your computer is offline.' });
    await assert.rejects(refused, /offline/);

    const lost = client.controlQueued(queued, 'resume');
    socket().drop();
    await assert.rejects(lost, /did not confirm/);
    await assert.rejects(client.controlQueued(queued, 'resume'), /Reconnect to Lucid/);
  } finally {
    client.close();
  }
});

test('happy path: a socket ask streams to done in the ledger', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  assert.equal(turn(client, id)!.state, 'sent');
  assert.equal(turn(client, id)!.transport, 'socket');
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().message({ type: 'done', requestId: id, text: 'hello', seq: 2 });
  const rec = turn(client, id)!;
  assert.equal(rec.state, 'done');
  assert.equal(rec.seq, 2);
  assert.equal(rec.frames, 1);
  client.close();
});

test('a send before the socket opens fails without queuing or replaying', async () => {
  const { client, socket } = await makeClient();
  let error = '';
  const id = client.ask('hi', {
    ...NOOP,
    onError: (message) => {
      error = message;
    },
  });
  await tick();
  assert.match(error, /Cannot reach Lucidity/);
  assert.equal(turn(client, id), undefined);
  assert.equal(client.snapshot().outbox, 0);
  socket().open();
  assert.ok(!socket().sent.some((frame) => JSON.parse(frame).kind === 'ask'));
  client.close();
});

test('a drop mid-stream marks the turn lost', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().drop();
  assert.equal(turn(client, id)!.state, 'lost');
  client.close();
});

test('timeout → lost → recovered → done when a late frame arrives', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 30 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(60); // first-token deadline elapses with no frame
  assert.equal(turn(client, id)!.state, 'lost'); // timeout → markLost
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 }); // it wasn't dead
  assert.equal(turn(client, id)!.state, 'streaming');
  socket().message({ type: 'done', requestId: id, text: 'he', seq: 2 });
  const states = turn(client, id)!.transitions.map((t) => t.state);
  for (const s of ['sent', 'timeout', 'lost', 'recovered', 'streaming', 'done'])
    assert.ok(states.includes(s as never), `expected a ${s} transition, got ${states.join(',')}`);
  client.close();
});

test('snapshot.lastTurnDropped flips true on an abandoned turn, clears on a newer done', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 10, lostGraceMs: 10 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(50); // first-token deadline → lost, then grace elapses → gave up
  assert.equal(turn(client, id)!.transitions.at(-1)!.detail, 'gave up');
  assert.equal(client.snapshot().lastTurnDropped, true); // the drop a green dot would hide
  // A newer turn that lands clears the signal — the dot goes green again.
  const id2 = client.ask('hi again', NOOP);
  socket().message({ type: 'done', requestId: id2, text: 'ok', seq: 1 });
  assert.equal(client.snapshot().lastTurnDropped, false);
  client.close();
});

test('a drop from a previous socket stops staining the dot once we reconnect', async () => {
  const { client, socket, sockets } = await makeClient({
    firstTokenTimeoutMs: 10,
    lostGraceMs: 10,
  });
  socket().open();
  client.ask('hi', NOOP);
  await tick(50);
  assert.equal(client.snapshot().lastTurnDropped, true);

  // Reconnecting is what a power cut, a relaunch or a "Use here" takeover does. The ledger is
  // persisted, so ungated this one drop kept the dot amber over a healthy socket indefinitely —
  // it only cleared when the human happened to send another message that landed.
  await tick(5); // so the new open lands after the drop's endedAt, not in the same millisecond
  client.reconnect();
  await tick();
  sockets[sockets.length - 1]!.open();
  assert.equal(client.snapshot().status, 'open');
  assert.equal(client.snapshot().lastTurnDropped, false);
  client.close();
});

test('a freshStart done is recorded as a session reset', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  const rec = turn(client, id)!;
  assert.equal(rec.state, 'done');
  assert.equal(rec.sessionReset, true);
  client.close();
});

test('Stop waits for the daemon to release the writer before recording cancellation', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  client.stop(id);
  assert.notEqual(turn(client, id)!.state, 'cancelled');
  socket().message({ type: 'cancelled', requestId: id, seq: 1 });
  assert.equal(turn(client, id)!.state, 'cancelled');
  client.close();
});

test('terminal callbacks carry the durable cursor for history reconciliation', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const seen: unknown[] = [];
  const callbacks: AskCallbacks = {
    ...NOOP,
    onDone: (text, meta) => seen.push(['done', text, meta.seq]),
    onError: (message, seq) => seen.push(['error', message, seq]),
    onCancelled: (_, seq) => seen.push(['cancelled', seq]),
  };
  for (const type of ['done', 'error', 'cancelled']) {
    const requestId = client.ask('hi', callbacks);
    socket().message({ type, requestId, seq: 8, text: 'answer', message: 'failed' });
  }
  assert.deepEqual(seen, [['done', 'answer', 8], ['error', 'failed', 8], ['cancelled', 8]]);
});

test('the ledger persists to the injected store on background', async () => {
  const { client, socket, box } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1 });
  client.noteBackground(); // flushes the recorder
  await tick(10);
  assert.ok(box.saved, 'expected a persisted ledger');
  assert.equal(box.saved!.find((t) => t.requestId === id)?.state, 'done');
  client.close();
});

test('sendIncident ships the ledger + snapshot and surfaces the daemon ack (#314 step 4)', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1 });

  let ack: { written: boolean; path?: string; summary?: string } | undefined;
  client.sendIncident({ onAck: (a) => (ack = a) }, { reason: 'test' });

  // An `incident` frame went out carrying the ledger, the snapshot, and the reason.
  const sent = socket().sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  const inc = sent.find((m) => m.kind === 'incident')!;
  assert.ok(inc, 'expected an incident frame on the wire');
  assert.ok(Array.isArray(inc.ledger) && (inc.ledger as unknown[]).length >= 1);
  assert.equal((inc.snapshot as { status?: string }).status, 'open');
  assert.equal(inc.reason, 'test');

  // The daemon acks under the incident request's own id → onAck fires with the class.
  socket().message({
    requestId: inc.id,
    kind: 'incident',
    written: true,
    path: '/Users/x/.lucidity/incidents/z.json',
    summary: 'inbound-loss: 0190… [HALF_OPEN]',
  });
  assert.ok(ack, 'expected an ack');
  assert.equal(ack!.written, true);
  assert.match(ack!.summary!, /inbound-loss/);
  client.close();
});

// ── Full-auto incidents (#314 step 5) — file with no tap, guarded hard ──

test('a session-reset auto-files an incident when the Mac is reachable', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  const auto = autoIncidents(socket());
  assert.equal(auto.length, 1);
  assert.equal(auto[0]!.focusRequestId, id);
  assert.match(String(auto[0]!.reason), /session reset/);
  client.close();
});

test('no auto-incident when the daemon is not in the room (undeliverable)', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  presence(socket(), false);
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  assert.equal(autoIncidents(socket()).length, 0);
  client.close();
});

test('autoIncident:false disables it — the manual paperplane still works', async () => {
  const { client, socket } = await makeClient({ autoIncident: false });
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  assert.equal(autoIncidents(socket()).length, 0);
  client.close();
});

test('a burst of bad turns files ONE auto-incident (throttled, whole ledger rides along)', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  presence(socket(), true);
  for (let i = 0; i < 3; i++) {
    const id = client.ask('hi', NOOP);
    socket().message({ type: 'done', requestId: id, text: 'x', seq: 1, freshStart: true });
  }
  assert.equal(autoIncidents(socket()).length, 1); // 5-min gap throttles the rest
  client.close();
});

test('a turn that gives up (timeout → lost → gave up) auto-files', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 30 });
  socket().open();
  presence(socket(), true);
  const id = client.ask('hi', NOOP); // no frames ever arrive
  await tick(90); // first-token deadline, then the (shortened) grace, both elapse
  assert.equal(turn(client, id)!.state, 'lost');
  assert.equal(autoIncidents(socket()).length, 1);
  assert.match(String(autoIncidents(socket())[0]!.reason), /cut off/);
  client.close();
});

// ── Pull-error recovery race (bug from the live #314 bundle) ──

test('a non-retryable pull error gives up without a phantom "recovered"', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 10_000 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(40); // no frames → first-token deadline → markLost
  assert.equal(turn(client, id)!.state, 'lost');
  client.pull(id, 0, NOOP); // a durable pull is now outstanding
  // The daemon says the log is gone — a non-retryable error under the turn's id.
  socket().message({ type: 'error', requestId: id, message: 'This turn is no longer available.' });
  const states = turn(client, id)!.transitions.map((t) => t.state);
  assert.ok(!states.includes('recovered'), `no phantom recovered; got ${states.join(',')}`);
  assert.equal(turn(client, id)!.transitions.at(-1)!.detail, 'gave up');
  assert.ok(turn(client, id)!.endedAt);
  client.close();
});

test('a retryable pull-deferred error keeps the grace timer, so the turn still settles', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 40 });
  socket().open();
  const id = client.ask('hi', NOOP);
  await tick(30); // first-token deadline → markLost (grace timer armed)
  client.pull(id, 0, NOOP);
  // Daemon mid-reconnect → a RETRYABLE pull error. Before the fix this phantom-recovered the turn
  // and cleared its grace timer, orphaning it forever; now it stays lost with the timer running.
  socket().message({ type: 'error', requestId: id, retryable: true, message: 'daemon offline' });
  await tick(60); // let the original grace window elapse
  assert.equal(turn(client, id)!.transitions.at(-1)!.detail, 'gave up'); // settled, not orphaned
  client.close();
});

test('Stop on a turn nothing is listening for asks for its outcome instead of doing nothing', async () => {
  const { client, socket } = await makeClient({ lostGraceMs: 10_000 });
  socket().open();
  const id = '0190bd5e-6c3f-7abc-8def-000000000777';
  const sentKinds = () => socket().sent.map((raw: string) => JSON.parse(raw).kind);
  client.stop(id); // no callbacks to settle with: still nothing to do
  assert.deepEqual(sentKinds().filter((kind: string) => kind === 'pull' || kind === 'cancel'), []);
  let done = '';
  client.stop(id, { sinceSeq: 0, cb: { ...NOOP, onDone: (text: string) => { done = text; } } });
  assert.deepEqual(sentKinds().filter((kind: string) => kind === 'pull' || kind === 'cancel'), ['pull', 'cancel']);
  assert.equal(client.hasSubscription(id), true);
  // The computer had already finished the turn, so it replays the outcome.
  socket().message({ type: 'done', requestId: id, text: 'finished earlier', seq: 1 });
  assert.equal(done, 'finished earlier');
  assert.equal(client.hasSubscription(id), false);
  client.close();
});

// ── The stuck-turn watchdog (#505) ──

const pulls = (socket: FakeSocket) =>
  socket.sent.map((raw) => JSON.parse(raw)).filter((m) => m.kind === 'pull');

test('a turn that goes quiet is asked about again and settles with the reply it missed', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  let done = '';
  let interrupted = 0;
  const id = client.ask('hi', { ...NOOP, onDone: (text) => { done = text; }, onInterrupted: () => { interrupted += 1; } });
  socket().message({ type: 'delta', requestId: id, text: 'half', seq: 1 });
  client.probeQuietTurns(Date.now() + 60_000); // not quiet for long enough yet
  assert.equal(pulls(socket()).length, 0);
  // The computer finished and the last frame never arrived, with the socket still open.
  client.probeQuietTurns(Date.now() + 3 * 60_000);
  assert.deepEqual(pulls(socket()).map((m) => [m.targetId, m.sinceSeq]), [[id, 1]]);
  assert.equal(interrupted, 0); // asking does not put a healthy turn into "reconnecting"
  socket().message({ type: 'done', requestId: id, text: 'half and the rest', seq: 2 });
  assert.equal(done, 'half and the rest');
  assert.equal(turn(client, id)!.state, 'done');
  assert.equal(autoIncidents(socket()).length, 1); // the Mac gets a record of the rescue
  assert.match(String(autoIncidents(socket())[0]!.reason), /watchdog/);
  client.close();
});

test('a quiet turn that is still running stays running, with no first-token clock restarted', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 10_000 });
  socket().open();
  const id = client.code('repo', 'build it', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'working', seq: 1 });
  client.probeQuietTurns(Date.now() + 3 * 60_000);
  socket().message({ type: 'queue_state', requestId: id, state: 'running', seq: 2 });
  await tick(60);
  assert.equal(turn(client, id)!.state, 'streaming');
  assert.equal(autoIncidents(socket()).length, 0);
  client.close();
});

/** A code turn that has gone quiet for three minutes and been asked about, on a clock the
 *  test moves by hand. */
async function probedTurn(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { client, socket } = await makeClient({ lostGraceMs: 10_000 });
  t.after(() => client.close());
  socket().open();
  const id = client.code('repo', 'build it', NOOP);
  const frame = (body: object) => socket().message({ requestId: id, ...body });
  const wait = (ms: number) => t.mock.timers.setTime(Date.now() + ms);
  frame({ type: 'delta', text: 'working', seq: 1 });
  wait(3 * 60_000);
  client.probeQuietTurns();
  assert.equal(pulls(socket()).length, 1);
  return { client, socket, id, frame, wait };
}

test('a long turn that answered the watchdog and finished later is not a rescue', async (t) => {
  const { client, socket, id, frame, wait } = await probedTurn(t);
  frame({ type: 'queue_state', state: 'running', seq: 2 });
  wait(5_000);
  frame({ type: 'done', text: 'built', seq: 3 });
  assert.equal(turn(client, id)!.state, 'done');
  assert.equal(autoIncidents(socket()).length, 0);
});

test('a turn that finishes long after an unanswered ask is not a rescue', async (t) => {
  const { socket, frame, wait } = await probedTurn(t);
  wait(60_000); // a computer without queue receipts says nothing about a running turn
  frame({ type: 'done', text: 'built', seq: 2 });
  assert.equal(autoIncidents(socket()).length, 0);
});

test('a replayed ending is still a rescue when an earlier running receipt comes with it', async (t) => {
  const { client, socket, frame, wait } = await probedTurn(t);
  wait(2 * 60_000); // the first answer was lost
  client.probeQuietTurns();
  frame({ type: 'queue_state', state: 'running', seq: 2 });
  frame({ type: 'done', text: 'built', seq: 3 });
  assert.equal(autoIncidents(socket()).length, 1);
});

test('a reply recovered by reconnecting is not credited to the watchdog', async (t) => {
  const { client, socket, frame, wait } = await probedTurn(t);
  socket().drop();
  client.reconnect();
  await tick();
  socket().open();
  wait(1_000);
  frame({ type: 'done', text: 'built', seq: 2 });
  assert.equal(autoIncidents(socket()).length, 0);
});

test('a provider retry reaches the turn, counts as life, and an unreadable one is ignored', async () => {
  const { client, socket } = await makeClient({ firstTokenTimeoutMs: 20, lostGraceMs: 10_000 });
  socket().open();
  const seen: unknown[] = [];
  const id = client.ask('hi', { ...NOOP, onRetry: (retry, seq) => seen.push([retry, seq]) });
  socket().message({ type: 'retry', requestId: id, attempt: 'eight', maxRetries: 10, retryInMs: 39_000, seq: 1 });
  socket().message({ type: 'retry', requestId: id, attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude', seq: 2 });
  await tick(60); // longer than the first-token clock, which a retrying provider must not trip
  assert.deepEqual(seen, [[{ attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' }, 2]]);
  assert.notEqual(turn(client, id)!.state, 'lost');
  client.close();
});

test('nothing is asked while the computer is out of the room', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'half', seq: 1 });
  presence(socket(), false);
  client.probeQuietTurns(Date.now() + 10 * 60_000);
  assert.equal(pulls(socket()).length, 0);
  client.close();
});

test('a pull that was never answered does not block the next one for good', async () => {
  const { client, socket } = await makeClient({ lostGraceMs: 10_000 });
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'half', seq: 1 });
  client.pull(id, 1, NOOP);
  client.pull(id, 1, NOOP); // still inside the retry window: one on the wire
  assert.equal(pulls(socket()).length, 1);
  // The interrupted turn is asked again once the first pull has clearly gone unanswered.
  client.probeQuietTurns(Date.now() + 60_000);
  assert.equal(pulls(socket()).length, 2);
  socket().message({ type: 'done', requestId: id, text: 'half and the rest', seq: 2 });
  assert.equal(turn(client, id)!.state, 'done');
  client.close();
});

// ── Background-freeze stranding (the "no reply after unlocking" gap) ──

test('resumeForeground strands an in-flight turn the reconnect left dangling', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  // Supersede the socket the way a foreground redial of a frozen corpse does: reconnect() detaches
  // the old socket's onclose, so failAll never runs and the turn is left 'streaming' with no
  // recovery armed — the reply is on the Mac but the phone would never pull it (a dead spinner).
  client.reconnect();
  assert.equal(turn(client, id)!.state, 'streaming'); // the stranding gap: still not recoverable
  // Returning to the foreground now marks it recoverable, so the open+present pull can finish it.
  client.resumeForeground();
  assert.equal(turn(client, id)!.state, 'lost');
  client.close();
});

test('a healthy foreground leaves a live streaming turn untouched', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const id = client.ask('hi', NOOP);
  socket().message({ type: 'delta', requestId: id, text: 'he', seq: 1 });
  assert.equal(turn(client, id)!.state, 'streaming');
  client.resumeForeground(); // socket open + fresh (not dead) → must NOT strand a live turn
  assert.equal(turn(client, id)!.state, 'streaming');
  client.close();
});

test('collapseHeartbeats summarizes healthy runs but keeps anomalies + imbalance', () => {
  const ev = (at: number, kind: RoomDiagEvent['kind'], detail?: string): RoomDiagEvent => ({
    at,
    kind,
    detail,
  });
  // A long healthy run collapses to one summary carrying both counts.
  const healthy: RoomDiagEvent[] = [];
  for (let i = 0; i < 6; i++) {
    healthy.push(ev(i * 1000, 'keepalive'), ev(i * 1000 + 100, 'pong'));
  }
  let out = collapseHeartbeats(healthy);
  assert.equal(out.length, 1);
  assert.match(out[0]!.detail!, /6 keepalive \/ 6 pong/);

  // A `send` in the middle breaks the run — it and the context around it survive; both runs fold.
  const withSend: RoomDiagEvent[] = [
    ...healthy.slice(0, 12),
    ev(5500, 'send', 'code'),
    ...healthy.slice(0, 12).map((e) => ev(e.at + 6000, e.kind)),
  ];
  out = collapseHeartbeats(withSend);
  assert.equal(out.filter((e) => e.kind === 'send').length, 1);
  assert.equal(out.filter((e) => e.detail?.includes('collapsed')).length, 2);

  // A short run (≤ MIN) is kept verbatim, not collapsed.
  const shortRun: RoomDiagEvent[] = [ev(0, 'keepalive'), ev(1, 'pong'), ev(2, 'send', 'ask')];
  assert.deepEqual(collapseHeartbeats(shortRun), shortRun);

  // An imbalance (keepalives with no pong — a stale socket) stays visible in the counts.
  const stale: RoomDiagEvent[] = [];
  for (let i = 0; i < 6; i++) stale.push(ev(i * 1000, 'keepalive'));
  assert.match(collapseHeartbeats(stale)[0]!.detail!, /6 keepalive \/ 0 pong/);
});

// ---- Attention board (#320) ------------------------------------------------
// The board is pushed by the daemon unprompted, so it has no `requestId` and no pending
// request behind it. Everything below the presence branch in handleMessage keys on
// `requestId`, so these prove it's handled above that and never reaches the pending lookup.

test('an unsolicited attention board reaches the callback', async () => {
  const got: [{ label?: string; text: string }[], string][] = [];
  const { client, socket } = await makeClient({ onAttentionBoard: (b, w) => got.push([b, w]) });
  socket().open();

  socket().message({
    type: 'attention_board',
    boards: [
      { label: 'SHIPPING', text: 'The deploy is still red.' },
      { text: 'Two things are overdue.' },
    ],
    writtenAt: '2026-07-19T07:30:00.000Z',
  });

  assert.deepEqual(got, [
    [
      [
        { label: 'SHIPPING', text: 'The deploy is still red.' },
        { text: 'Two things are overdue.' },
      ],
      '2026-07-19T07:30:00.000Z',
    ],
  ]);
  client.close();
});

test('pushed cards preserve task links while tolerating old or malformed entries', async () => {
  const got: unknown[] = [];
  const { client, socket } = await makeClient({ onAttentionBoard: (boards) => got.push(boards) });
  socket().open();
  socket().message({
    type: 'attention_board',
    boards: [
      null,
      { label: 'WORK', text: 'Ship it.', taskId: 'task-1' },
      { text: 'Older card.' },
      { text: 'No target.', taskId: 42 },
      { text: 'Blank target.', taskId: ' ' },
    ],
    writtenAt: '2026-09-15T07:30:00.000Z',
  });
  assert.deepEqual(got, [[
    { label: 'WORK', text: 'Ship it.', taskId: 'task-1' },
    { text: 'Older card.' },
    { text: 'No target.' },
    { text: 'Blank target.' },
  ]]);
  client.close();
});

test('styled cards survive push and pull while invalid styles keep their plain text', async () => {
  const pushes: unknown[] = [];
  const pulls: unknown[] = [];
  const { client, socket } = await makeClient({ onAttentionBoard: (boards) => pushes.push(boards) });
  socket().open();
  const styled = {
    label: 'WORK',
    text: 'Ship the release.',
    taskId: 'task-1',
    segments: [{ symbol: 'arrow' }, { text: 'Ship the release', emphasis: true }, { text: '.' }],
  };
  const boards = [
    styled,
    { text: 'Older card.' },
    { text: 'Keep this text.', segments: [{ text: 'Replace it.' }] },
    { text: 'Unknown icon.', segments: [{ symbol: 'future' }, { text: 'Unknown icon.' }] },
  ];
  const writtenAt = '2026-09-15T07:30:00.000Z';
  socket().message({ type: 'attention_board', boards, writtenAt });
  client.attention((reply) => pulls.push(reply), { refresh: true });
  const requestId = JSON.parse(socket().sent.at(-1)!).id as string;
  socket().message({ requestId, kind: 'attention', board: { boards, writtenAt } });
  const expected = [
    styled,
    { text: 'Older card.' },
    { text: 'Keep this text.' },
    { text: 'Unknown icon.' },
  ];
  assert.deepEqual(pushes, [expected]);
  assert.deepEqual(pulls, [{ boards: expected, writtenAt }]);
  client.close();
});

// A board with no usable text is dropped rather than rendering an empty card, but its
// siblings still land — one bad entry shouldn't cost the whole set.
test('entries without text are dropped, the rest survive', async () => {
  const got: { label?: string; text: string }[][] = [];
  const { client, socket } = await makeClient({ onAttentionBoard: (b) => got.push(b) });
  socket().open();

  socket().message({
    type: 'attention_board',
    boards: [{ label: 'EMPTY' }, { text: 'real board' }, { text: '' }],
    writtenAt: '2026-07-19T07:30:00.000Z',
  });

  assert.deepEqual(got, [[{ text: 'real board' }]]);
  client.close();
});

test('back-to-back boards both land — no seq dedup on an unsolicited frame', async () => {
  const got: string[] = [];
  const { client, socket } = await makeClient({
    onAttentionBoard: (b) => got.push(b[0]!.text),
  });
  socket().open();

  socket().message({
    type: 'attention_board',
    boards: [{ text: 'first' }],
    writtenAt: '2026-07-19T07:30:00.000Z',
  });
  socket().message({
    type: 'attention_board',
    boards: [{ text: 'second' }],
    writtenAt: '2026-07-19T09:00:00.000Z',
  });

  assert.deepEqual(got, ['first', 'second']);
  client.close();
});

test('a malformed board is dropped rather than delivered half-empty', async () => {
  const got: unknown[] = [];
  const { client, socket } = await makeClient({ onAttentionBoard: (b) => got.push(b) });
  socket().open();

  socket().message({ type: 'attention_board', boards: [{ text: 'no timestamp' }] });
  socket().message({ type: 'attention_board', writtenAt: '2026-07-19T07:30:00.000Z' });
  socket().message({ type: 'attention_board', boards: [], writtenAt: '2026-07-19T07:30:00.000Z' });

  assert.deepEqual(got, []);
  client.close();
});

// The daemon pushes a fresh repo list when the Mac's checkout moves (#121 follow-up). It arrives
// with no requestId, so — like the attention board — it has to be caught before the pending/seq
// path, which keys on requestId. This pins the unsolicited path.
test('an unsolicited repos frame (no requestId) refreshes the repo list', async () => {
  const got: unknown[][] = [];
  const { client, socket } = await makeClient({ onReposPush: (r) => got.push(r) });
  socket().open();

  const repos = [{ id: 'opencore/lucidity', branch: 'main', allowInPlace: true }];
  socket().message({ kind: 'repos', repos });

  assert.equal(got.length, 1);
  assert.deepEqual(got[0], repos);
  client.close();
});

// A normal repos REPLY carries a requestId and must go through the pending-request path, NOT the
// unsolicited push handler — otherwise every poll would double-apply.
test('a repos reply (with requestId) does not fire the unsolicited push handler', async () => {
  const got: unknown[][] = [];
  const { client, socket } = await makeClient({ onReposPush: (r) => got.push(r) });
  socket().open();

  socket().message({ requestId: 'req-1', kind: 'repos', repos: [{ id: 'x', allowInPlace: true }] });

  assert.equal(got.length, 0);
  client.close();
});

// The `attention` response kind shipped missing from asResponse's hand-written whitelist, so
// every pull hung until its 90s timeout while the push path made the card update anyway —
// looking like a slow spinner rather than a dropped frame. This pins the reply path.
test('an attention response resolves its pending request', async () => {
  const got: unknown[] = [];
  const { client, socket } = await makeClient();
  socket().open();

  client.attention((reply) => got.push(reply), { refresh: true });
  const id = JSON.parse(socket().sent.at(-1)!).id as string;
  socket().message({
    requestId: id,
    kind: 'attention',
    board: { boards: [{ label: 'WORK', text: 'Ship it.', taskId: 'task-1' }], writtenAt: '2026-07-20T09:00:00.000Z' },
  });

  assert.deepEqual(got, [
    { boards: [{ label: 'WORK', text: 'Ship it.', taskId: 'task-1' }], writtenAt: '2026-07-20T09:00:00.000Z' },
  ]);
  client.close();
});

// ---- Two devices, one phone slot (#221) ------------------------------------
// The storm this prevents: the relay closes whichever phone loses the room, and a client that
// treats that like any other drop redials, evicting the other one, forever. So the assertion
// that matters is the ABSENCE of a reconnect after the conflict frame.

test('a device conflict parks the client instead of redialing', async () => {
  const yields: (DeviceYield | null)[] = [];
  const { client, socket, sockets } = await makeClient({ onYield: (o) => yields.push(o) });
  socket().open();

  socket().message({ type: 'device_conflict', outcome: 'rejected' });
  assert.deepEqual(yields, [null, 'rejected']);
  assert.equal(client.getStatus(), 'closed');
  assert.equal(client.snapshot().yielded, 'rejected');

  // The close the relay sends right after — the one that used to start the duel.
  socket().drop(1005);
  assert.equal(
    client.getDiagLog().some((e: RoomDiagEvent) => e.kind === 'reconnect'),
    false
  );

  // Nor does any of the automatic recovery machinery bring it back.
  client.resumeForeground();
  client.reconnect();
  await tick();
  assert.equal(sockets.length, 1);
  client.close();
});

test('useHere reclaims the room with a takeover claim, once', async () => {
  const { client, socket, sockets, urls } = await makeClient();
  socket().open();
  socket().message({ type: 'device_conflict', outcome: 'evicted' });
  socket().drop(1005);

  client.useHere();
  await tick();
  assert.equal(sockets.length, 2);
  assert.match(urls[1]!, /takeover=1/);

  sockets[1]!.open();
  assert.equal(client.getStatus(), 'open');
  assert.equal(client.snapshot().yielded, null);

  // The claim is spent: an ordinary reconnect afterwards must not keep stealing the room.
  client.reconnect();
  await tick();
  assert.equal(sockets.length, 3);
  assert.doesNotMatch(urls[2]!, /takeover=1/);
  client.close();
});

test('an observing device can switch control before explicitly sending its draft', async (t) => {
  const { client, socket, sockets, urls } = await makeClient();
  t.after(() => client.close());
  socket().open();
  socket().message({ ...client.getComputerPresence(), readOnly: true });

  assert.equal(client.getStatus(), 'open');
  assert.equal(client.availability('code').state, 'other_device');
  assert.equal(client.availability('code').canSend, false);
  assert.equal(client.availability('getConfig').canSend, true);

  client.useHere();
  await tick();
  assert.equal(sockets.length, 2);
  assert.match(urls[1]!, /takeover=1/);
  socket().open();
  assert.equal(client.availability('code').canSend, true);
  // Switching control must not submit anything on its own.
  assert.equal(client.snapshot().outbox, 0);
  assert.equal(socket().sent.some((raw) => JSON.parse(raw).kind === 'code'), false);

  client.code('repo', 'kept draft', NOOP);
  assert.equal(socket().sent.filter((raw) => JSON.parse(raw).kind === 'code').length, 1);
});

test('live presence clears a previous observer warning when control becomes available', async (t) => {
  const yields: (DeviceYield | null)[] = [];
  const { client, socket, sockets } = await makeClient({ onYield: (o) => yields.push(o) });
  t.after(() => client.close());
  socket().open();
  socket().message({ ...client.getComputerPresence(), readOnly: true });
  assert.equal(yields.at(-1), 'rejected');
  assert.equal(client.availability('code').canSend, false);

  socket().message({ ...client.getComputerPresence(), readOnly: false });
  assert.equal(yields.at(-1), null);
  assert.equal(client.availability('code').canSend, true);
  assert.equal(sockets.length, 1);
  assert.equal(client.snapshot().outbox, 0);
});

test('Send takes control and dispatches once after fresh relay presence', async t => {
  const { client, socket, sockets, urls } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const observed = { ...client.getComputerPresence(), readOnly: true };
  socket().message(observed);
  const sending = client.useHereForSend(new AbortController().signal).then(() => {
    assert.equal(client.availability('code').canSend, true);
    client.code('repo', 'kept draft', NOOP);
  });
  await tick();
  assert.equal(sockets.length, 2);
  assert.match(urls[1]!, /takeover=1/);
  socket().onopen?.();
  await tick();
  assert.equal(socket().sent.some(raw => JSON.parse(raw).kind === 'code'), false);
  socket().message({ ...observed, readOnly: false });
  await sending;
  socket().message({ ...observed, readOnly: false });
  assert.equal(socket().sent.filter(raw => JSON.parse(raw).kind === 'code').length, 1);
});

test('cancelled Send never dispatches when control arrives later', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  socket().message({ ...client.getComputerPresence(), readOnly: true });
  const controller = new AbortController();
  const sending = client.useHereForSend(controller.signal).then(() => client.code('repo', 'old draft', NOOP));
  const rejected = assert.rejects(sending, /Send cancelled/);
  controller.abort();
  await rejected;
  await tick();
  socket().open();
  assert.equal(socket().sent.some(raw => JSON.parse(raw).kind === 'code'), false);
});

test('Send also reclaims control from a parked connection', async t => {
  const { client, socket, urls } = await makeClient();
  t.after(() => client.close());
  socket().open();
  socket().message({ type: 'device_conflict', outcome: 'evicted' });
  socket().drop(1005);
  const sending = client.useHereForSend(new AbortController().signal).then(() => client.ask('Send here', NOOP));
  await tick();
  assert.match(urls.at(-1)!, /takeover=1/);
  socket().onopen?.();
  await tick();
  assert.equal(socket().sent.some(raw => JSON.parse(raw).kind === 'ask'), false);
  presence(socket(), true);
  await sending;
  assert.equal(socket().sent.filter(raw => JSON.parse(raw).kind === 'ask').length, 1);
});

test('Send preserves the draft if takeover times out or changes computer', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  socket().message({ ...client.getComputerPresence(), readOnly: true });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const timeout = assert.rejects(client.useHereForSend(new AbortController().signal), /Could not take control.*draft is kept/);
  t.mock.timers.tick(10_000);
  await timeout;
  t.mock.timers.reset();
  await tick();
  socket().open();
  const previous = client.getComputerPresence()!;
  const changed = assert.rejects(client.useHereForSend(new AbortController().signal), /Computer changed/);
  await tick();
  socket().onopen?.();
  socket().message({ ...previous, readOnly: false, computer: { ...previous.computer, id: 'different' } });
  await changed;
  assert.equal(client.snapshot().outbox, 0);
});

test('Send stops on rejected control or a closed client', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const observed = { ...client.getComputerPresence(), readOnly: true };
  const rejected = assert.rejects(client.useHereForSend(new AbortController().signal), /still has control/);
  await tick();
  socket().onopen?.();
  socket().message(observed);
  await rejected;
  const closed = assert.rejects(client.useHereForSend(new AbortController().signal), /Connection closed/);
  client.close();
  await closed;
});

test('a parked client requires explicit takeover before a new request', async () => {
  const { client, socket, sockets } = await makeClient();
  socket().open();
  socket().message({ type: 'device_conflict', outcome: 'rejected' });
  socket().drop(1005);
  client.ask('are you there', NOOP);
  await tick();
  assert.equal(sockets.length, 1);
  assert.equal(client.snapshot().outbox, 0);
  client.close();
});

test('early sessions, approvals, and control acknowledgements route independently of the running turn', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  const seen: string[] = [];
  const targetId = client.ask('hi', {
    ...NOOP,
    onSession: (id) => seen.push(id),
    onApproval: (a) => seen.push(a.id),
    onApprovalResolved: (id) => seen.push(`resolved:${id}`),
  });
  const approvalId = '0190bd5e-6c3f-7abc-8def-000000000009';
  socket().message({ type: 'session', requestId: targetId, sessionId: 'provider-bound', seq: 1 });
  socket().message({
    type: 'approval_request',
    requestId: targetId,
    id: approvalId,
    toolName: 'Shell',
    seq: 2,
  });
  const permission = client.permission(targetId, approvalId, 'deny');
  const control = JSON.parse(socket().sent.at(-1)!);
  assert.equal(control.kind, 'permission');
  assert.equal(control.targetId, targetId);
  socket().message({ type: 'approval_resolved', requestId: targetId, id: approvalId, seq: 3 });
  socket().message({ kind: 'control', requestId: control.id, accepted: true });
  await permission;
  const correction = client.steer(targetId, 'correction');
  const steering = JSON.parse(socket().sent.at(-1)!);
  const rejected = assert.rejects(correction, /already completed/);
  socket().message({
    kind: 'control',
    requestId: steering.id,
    accepted: false,
    message: 'already completed',
  });
  await rejected;
  assert.deepEqual(seen, ['provider-bound', approvalId, `resolved:${approvalId}`]);
  socket().message({ type: 'done', requestId: targetId, text: 'done', seq: 4 });
  client.close();
});

test('never paired and legacy daemons reject a prompt before it enters the transport', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  for (const state of [
    { type: 'presence', daemonConnected: false, computer: null },
    { type: 'presence', daemonConnected: true, machine: 'Old computer' },
  ]) {
    socket().message(state);
    let error = '';
    client.ask('keep this draft', {
      ...NOOP,
      onError: (value) => {
        error = value;
      },
    });
    await tick();
    assert.ok(error);
  }
  assert.equal(client.snapshot().outbox, 0);
  assert.ok(!socket().sent.some((frame) => JSON.parse(frame).kind === 'ask'));
  client.close();
});

test('even a legacy retryable error never replays uncertain coding work', async () => {
  const { client, socket } = await makeClient();
  socket().open();
  let error = '';
  const id = client.code('repo', 'edit the file', {
    ...NOOP,
    onError: (value) => {
      error = value;
    },
  });
  socket().message({ type: 'error', requestId: id, retryable: true, message: 'offline' });
  assert.equal(error, 'offline');
  assert.equal(client.snapshot().pending, 0);
  await tick(2700);
  assert.equal(socket().sent.filter((frame) => JSON.parse(frame).kind === 'code').length, 1);
  client.close();
});

test('automation results are correlated and validated; writes return their durable run ID', async () => {
  const { client, socket } = await makeClient();
  try {
    socket().open(); presence(socket(), true);
    const promise = client.automations();
    const request = JSON.parse(socket().sent.at(-1)!);
    assert.equal(request.kind, 'getAutomations');
    const snapshot = { jobs: [], runs: [], connections: { figma: true, pinterest: false }, scheduledWork: true };
    socket().message({ kind: 'automations', requestId: request.id, snapshot });
    assert.equal((await promise).connections.figma, true);
    const command = client.manageAutomation({ action: 'run', jobId: 'designer', stage: 'design' });
    const mutation = JSON.parse(socket().sent.at(-1)!);
    assert.equal(mutation.kind, 'automation');
    socket().message({ kind: 'automations', requestId: mutation.id, snapshot: { ...snapshot, runId: 'saved-run' } });
    assert.equal((await command).runId, 'saved-run');
    const malformed = client.automations();
    socket().message({ kind: 'automations', requestId: JSON.parse(socket().sent.at(-1)!).id, snapshot: { runs: 'bad' } });
    await assert.rejects(malformed, /Update Lucidity/);
  } finally { client.close(); }
});


test('project planning retains its durable ID across reconnect and never enters passive chat', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const id = '01900000-0000-7000-8000-000000000099';
  const context = { capturedAt: '2026-09-24T09:29:00.000Z', timeZone: 'Asia/Kolkata', organizationId: null, organizations: [] };
  const results: string[] = [];
  client.planProject(id, 'Create a vacation project', context, NOOP);
  const first = socket().sent.map((raw) => JSON.parse(raw)).find((frame) => frame.kind === 'ask');
  assert.equal(first.id, id);
  assert.deepEqual(first.projectPlan, context);
  client.planProject(id, 'Create a vacation project', context, { ...NOOP, onInterrupted: () => {}, onDone: (text) => results.push(text) });
  assert.equal(socket().sent.map((raw) => JSON.parse(raw)).filter((frame) => frame.kind === 'ask').length, 1);
  assert.ok(socket().sent.map((raw) => JSON.parse(raw)).some((frame) => frame.kind === 'pull' && frame.targetId === id));
  socket().message({ type: 'done', requestId: id, purpose: 'project-plan', text: '{"status":"ready"}', seq: 1 });
  assert.deepEqual(results, ['{"status":"ready"}']);

  const observed: unknown[] = [];
  const observer = new LucidRoomClient({ url: 'ws://test', getToken: async () => 'tok', onObservedEvent: (event) => observed.push(event), socketFactory: () => socket() as unknown as WebSocket });
  t.after(() => observer.close());
  await observer.connect();
  socket().open();
  socket().message({ type: 'done', requestId: id, purpose: 'project-plan', text: '{"status":"ready"}', seq: 1 });
  assert.deepEqual(observed, []);
});

test('command catalogs are correlated, provider-specific, and fail promptly when offline', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const result = client.listCommands('codex');
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'commands');
  assert.equal(sent.provider, 'codex');
  const commands = [{ name: 'compact', description: 'Compact conversation', argumentHint: '' }];
  socket().message({ kind: 'commands', requestId: sent.id, provider: 'codex', commands });
  assert.deepEqual(await result, commands);
  presence(socket(), false);
  const before = socket().sent.length;
  await assert.rejects(client.listCommands('claude'), /offline|Open Lucidity/);
  assert.equal(socket().sent.length, before);
});

test('planning uses an isolated request and ignores late planning output after Stop', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  let done = false, stopped = false;
  const id = '01900000-0000-7000-8000-000000000088';
  client.planDay(id, 'Clean my room', { phase: 'extract', projects: [] }, {
    onDelta() {}, onDone() { done = true; }, onError(message) { assert.fail(message); }, onCancelled() { stopped = true; },
  });
  const payload = JSON.parse(socket().sent.at(-1)!);
  assert.equal(payload.kind, 'ask');
  assert.equal(payload.dayPlan.phase, 'extract');
  assert.equal(payload.resume, undefined);
  assert.equal(payload.queue, undefined);
  client.stop(id);
  assert.equal(stopped, false);
  socket().message({ type: 'cancelled', requestId: id, seq: 1 });
  assert.ok(stopped);
  socket().message({ type: 'done', requestId: id, text: '{}', purpose: 'day-plan' });
  assert.equal(done, false);
});

test('planning retries use the chosen provider for availability and both thinking phases without changing defaults', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => { setSharedRoomClient(null); client.close(); });
  socket().open();
  setSharedRoomClient(client);
  const current = client.getComputerPresence()!;
  socket().message({ ...current, runtime: { ...current.runtime, defaults: { chat: 'claude', code: 'claude' },
    providers: { ...current.runtime!.providers, claude: { auth: 'login_required', allowance: 'unknown' } },
  } });
  const signal = new AbortController().signal;
  assert.equal(client.availability('day-plan').canSend, false);
  await preparePlanningComputer('codex', signal);
  for (const context of [{ phase: 'extract' as const, projects: [] }, { phase: 'match' as const, actions: [], candidates: [] }]) {
    const pending = thinkAboutDay('My saved words', context, signal, 'codex');
    const payload = JSON.parse(socket().sent.at(-1)!);
    assert.equal(payload.provider, 'codex');
    assert.equal(payload.prompt, 'My saved words');
    assert.equal(payload.dayPlan.phase, context.phase);
    assert.equal(payload.resume, undefined);
    assert.equal(payload.queue, undefined);
    socket().message({ type: 'done', requestId: payload.id, text: '{"ok":true}', purpose: 'day-plan' });
    assert.deepEqual(await pending, { ok: true });
  }
  assert.equal(client.getComputerPresence()?.runtime?.defaults.code, 'claude');
  assert.equal(socket().sent.some((raw) => JSON.parse(raw).kind === 'setConfig'), false);
});

test('a manual planning retry refreshes expired sign-in and a stopped refresh never starts inference', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => { setSharedRoomClient(null); client.close(); });
  socket().open();
  setSharedRoomClient(client);
  const ready = client.getComputerPresence()!;
  for (const cancel of [false, true]) {
    socket().message({ ...ready, runtime: { ...ready.runtime, providers: {
      ...ready.runtime!.providers, claude: { auth: 'login_required', allowance: 'unknown' },
    } } });
    const controller = new AbortController();
    const pending = preparePlanningComputer('claude', controller.signal);
    const payload = JSON.parse(socket().sent.at(-1)!);
    assert.equal(payload.kind, 'models');
    assert.equal(payload.provider, 'claude');
    if (cancel) {
      controller.abort();
      // Stop settles immediately, even if the provider check never replies.
      await assert.rejects(pending, /Review stopped/);
    }
    socket().message(ready);
    socket().message({ kind: 'models', requestId: payload.id, models: [] });
    if (!cancel) await pending;
  }
  assert.equal(socket().sent.some((raw) => JSON.parse(raw).kind === 'ask'), false);
});

test('pull preserves a durable execution error instead of replacing it with a delivery failure', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  presence(socket(), true);
  const errors: unknown[] = [];
  const callbacks: AskCallbacks = {
    ...NOOP,
    onInterrupted: () => {},
    onGaveUp: () => assert.fail('Stored terminal errors are not missing history'),
    onError: (...args) => errors.push(args),
  };
  const id = client.ask('change a file', callbacks);
  client.pull(id, 0, callbacks);
  socket().message({ type: 'error', requestId: id, seq: 3, code: 'interrupted_unknown', message: 'Review its work before continuing.' });
  assert.deepEqual(errors, [['Review its work before continuing.', 3, 'interrupted_unknown', undefined]]);
  assert.equal(turn(client, id)!.state, 'error');
  assert.equal(socket().sent.filter((raw) => JSON.parse(raw).kind === 'ask').length, 1);
});
test('usage reads settle through the room and reject malformed or mismatched snapshots', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, runtime: { ...current.runtime, features: [...current.runtime!.features, 'usage'] } });
  const valid = { provider: 'codex', status: 'available', sampledAt: new Date().toISOString(), windows: [
    { id: 'weekly', label: 'Weekly', usedPercent: 42, windowMinutes: 10080, resetsAt: null },
  ] };
  for (const usage of [valid, { ...valid, provider: 'claude' }, { ...valid, windows: [{ ...valid.windows[0], usedPercent: -1 }] }]) {
    const pending = client.readUsage('codex');
    const sent = JSON.parse(socket().sent.at(-1)!);
    assert.equal(sent.kind, 'usage');
    socket().message({ kind: 'usage', requestId: sent.id, usage });
    if (usage === valid) assert.deepEqual(await pending, valid);
    else await assert.rejects(pending, /unavailable/);
  }
});


test('video chunks are acknowledged separately and code turns carry only the video reference and thumbnail', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const videoId = '01900000-0000-7000-8000-000000000088';
  const pending = client.uploadVideo({ action: 'chunk', videoId, offset: 0, base64: 'YWJj' });
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'video-upload');
  socket().message({ kind: 'video-upload', requestId: sent.id, receipt: { videoId, offset: 3, ready: false } });
  assert.equal((await pending).offset, 3);
  const videoIds = [videoId, '01900000-0000-7000-8000-000000000089', '01900000-0000-7000-8000-000000000090'];
  client.code('repo', 'Inspect these clips', NOOP, undefined, undefined, undefined,
    videoIds.map(id => ({ mediaType: 'image/jpeg', dataBase64: 'thumb', video: { id } })));
  const code = JSON.parse(socket().sent.at(-1)!);
  assert.deepEqual(code.videos, videoIds);
  assert.deepEqual(code.images, videoIds.map(() => ({ mediaType: 'image/jpeg', dataBase64: 'thumb' })));
});

test('interrupted video chunks reject promptly and are not replayed as coding turns', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const pending = client.uploadVideo({ action: 'finish', videoId: '01900000-0000-7000-8000-000000000088' });
  const rejected = assert.rejects(pending, /interrupt|disconnect|connection/i);
  socket().drop();
  await rejected;
  await tick();
  assert.equal(client.snapshot().pending, 0);
});

test('progress notices are validated and deduplicated without entering the answer', async (t) => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const notices: unknown[] = [], answers: string[] = [];
  const id = client.code('repo', 'work', { ...NOOP,
    onCodingProgress: progress => notices.push(progress), onDone: text => answers.push(text) });
  const progress = { state: 'uncertain', detail: 'Still running', checkedAt: 2000, lastActivityAt: 1000 };
  socket().message({ type: 'coding_progress', requestId: id, seq: 1, progress: { ...progress, state: 'kill' } });
  socket().message({ type: 'coding_progress', requestId: id, seq: 2, progress });
  socket().message({ type: 'coding_progress', requestId: id, seq: 2, progress });
  socket().message({ type: 'done', requestId: id, seq: 3, text: 'Finished' });
  assert.deepEqual(notices, [progress]);
  assert.deepEqual(answers, ['Finished']);
  assert.equal(socket().sent.some(frame => JSON.parse(frame).kind === 'cancel'), false);
});

test('unsolicited worktree updates are schema-validated and bound to the connected computer', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const computerId = client.getComputerPresence()!.computer!.id;
  const received: unknown[] = [];
  const unsubscribe = client.subscribeWorkspaces((snapshot, id) => received.push({ snapshot, id }));
  const snapshot = { workers: [], operations: [], scope: { repoIds: ['repo'], revision: 1 } };
  socket().message({ kind: 'workspace-update', computerId: 'wrong', snapshot });
  socket().message({ kind: 'workspace-update', computerId, snapshot: { workers: 'invalid' } });
  socket().message({ kind: 'workspace-update', computerId, snapshot: { workers: [] } });
  assert.equal(received.length, 0);
  socket().message({ kind: 'workspace-update', computerId, snapshot });
  assert.deepEqual(received, [{ snapshot, id: computerId }]);
  unsubscribe();
  socket().message({ kind: 'workspace-update', computerId, snapshot });
  assert.equal(received.length, 1);
});

test('file chunks are acknowledged independently and chat carries only the uploaded ID', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const fileId = '01900000-0000-7000-8000-000000000088';
  const pending = client.uploadFile({ action: 'chunk', fileId, offset: 0, base64: 'YWJj' });
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'file-upload');
  socket().message({ kind: 'file-upload', requestId: sent.id, receipt: { fileId, offset: 3, ready: false } });
  assert.equal((await pending).offset, 3);
  client.code('repo', 'Read', NOOP, undefined, undefined, undefined, [{ mediaType: 'image/jpeg', dataBase64: '',
    file: { name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: '' }, upload: { fileId } }]);
  const code = JSON.parse(socket().sent.at(-1)!);
  assert.deepEqual(code.uploadedFiles, [fileId]);
  assert.deepEqual(code.files, []); assert.deepEqual(code.images, []);
});
test('interrupted file uploads reject and leave no chat recovery request', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const pending = client.uploadFile({ action: 'finish', fileId: '01900000-0000-7000-8000-000000000088' });
  const rejected = assert.rejects(pending, /interrupt|disconnect|connection/i);
  socket().drop(); await rejected; await tick();
  assert.equal(client.snapshot().pending, 0);
});

test('older computers reject uploaded file references before a chat is sent', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, runtime: { ...current.runtime, features: current.runtime!.features.filter(f => f !== 'file-upload') } });
  const before = socket().sent.length;
  let error = '';
  client.code('repo', 'Read', { ...NOOP, onError: message => { error = message; } }, undefined, undefined, undefined,
    [{ mediaType: 'image/jpeg', dataBase64: '', upload: { fileId: '01900000-0000-7000-8000-000000000088' } }]);
  await tick();
  assert.equal(socket().sent.length, before);
  assert.match(error, /Update Lucidity/);
  await assert.rejects(client.uploadFile({ action: 'finish', fileId: '01900000-0000-7000-8000-000000000088' }), /Update Lucidity/);
});

test('compaction events reach the active turn without being mistaken for a final answer', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const phases: string[] = [];
  let done = false;
  client.code('repo', 'Continue', { ...NOOP, onCompaction: phase => phases.push(phase), onDone: () => { done = true; } });
  const sent = JSON.parse(socket().sent.at(-1)!);
  for (const phase of ['start', 'invalid', 'end'])
    socket().message({ type: 'compaction', requestId: sent.id, phase });
  assert.deepEqual(phases, ['start', 'end']);
  assert.equal(done, false);
});

test('live and replayed timing callbacks retain the daemon clock', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const frames: { at?: unknown }[] = [];
  client.code('repo', 'Continue', { ...NOOP, onTiming: frame => frames.push(frame) });
  const sent = JSON.parse(socket().sent.at(-1)!);
  socket().message({ type: 'queue_state', state: 'running', requestId: sent.id, at: 10_000 });
  socket().message({ type: 'done', text: 'Done', requestId: sent.id, at: 70_000 });
  assert.deepEqual(frames.map(frame => frame.at), [10_000, 70_000]);
});

test('accepted remote steering invalidates its conversation without another turn or control transfer', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close()); socket().open();
  const scopes: unknown[] = [];
  client.subscribeCodeHistory(scope => scopes.push(scope));
  const before = socket().sent.length;
  const frame = { kind: 'control', requestId: '01900000-0000-7000-8000-000000000081', accepted: true,
    historyScope: { kind: 'code', repoId: 'repo', mode: 'in-place' } };
  socket().message(frame);
  assert.deepEqual(scopes, [frame.historyScope]);
  socket().message({ ...frame, accepted: false });
  socket().message({ ...frame, historyScope: { kind: 'ask', repoId: 'repo' } });
  socket().message({ ...frame, historyScope: undefined });
  assert.equal(scopes.length, 1);
  assert.equal(socket().sent.length, before, 'notification itself only schedules a read');
  const sending = client.steer('01900000-0000-7000-8000-000000000082', 'Correction');
  const request = JSON.parse(socket().sent.at(-1)!);
  socket().message({ ...frame, requestId: request.id });
  assert.equal(await sending, request.id, 'local echoes use the durable steering identity');
});

test('attachment reads stay passive for an observer and reject malformed download responses', async t => {
  const { client, socket } = await makeClient(); t.after(() => client.close()); socket().open();
  const current = client.getComputerPresence()!;
  socket().message({ ...current, automaticControl: 1, controlRevision: 7, deviceId: 'phone', controllerId: 'desktop', readOnly: true,
    runtime: { ...current.runtime, features: [...current.runtime!.features, 'chat-attachments'] } });
  const attachment = { id: '01900000-0000-7000-8000-000000000089', name: 'photo.jpg', mediaType: 'image/jpeg', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const command = { attachmentId: attachment.id, requestId: '01900000-0000-7000-8000-000000000088', offset: 0, length: 3 };
  const loading = client.readAttachment(command);
  const sent = JSON.parse(socket().sent.at(-1)!);
  assert.equal(sent.kind, 'attachment-read'); assert.equal(sent.type, undefined, 'opening a file does not claim control');
  const result = { attachment, offset: 0, base64: 'YWJj', eof: true };
  socket().message({ kind: 'attachment-read', requestId: sent.id, result });
  assert.deepEqual(await loading, result);
  const invalid = client.readAttachment(command);
  const next = JSON.parse(socket().sent.at(-1)!);
  socket().message({ kind: 'attachment-read', requestId: next.id, result: { offset: 0 } });
  await assert.rejects(invalid, /invalid attachment/);
});

test('accepted uploads and generated attachments reach their own callbacks once', async t => {
  const { client, socket } = await makeClient(); t.after(() => client.close()); socket().open();
  const accepted: unknown[] = [], generated: unknown[] = [];
  const id = client.ask('Look', { ...NOOP, onAttachments: (refs, requestId) => accepted.push({ refs, requestId }), onAttachment: ref => generated.push(ref) });
  const attachment = { id: '01900000-0000-7000-8000-000000000089', name: 'photo.jpg', mediaType: 'image/jpeg', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  socket().message({ type: 'accepted', requestId: id, scope: { kind: 'ask' }, seq: 1, attachments: [attachment] });
  const frame = { type: 'attachment', requestId: id, seq: 2, attachment: { ...attachment, origin: 'generated' } };
  socket().message(frame); socket().message(frame);
  assert.deepEqual(accepted, [{ refs: [attachment], requestId: id }]);
  assert.deepEqual(generated, [frame.attachment]);
});


test('Code delivers only contiguous deltas and suppresses duplicates', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const text: string[] = [];
  client.code('repo', 'Fixture', { ...NOOP, onDelta: value => text.push(value) },
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, turnId);
  for (const frame of outOfOrderDeltas.slice(0, 3)) socket().message(frame);
  assert.deepEqual(text, ['A']);
  socket().message(outOfOrderDeltas[3]);
  assert.deepEqual(text, ['A', 'B', 'C']);
});


test('a mobile Code gap retries only output and falls back to scoped history', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  socket().open();
  const history: unknown[] = [], text: string[] = [];
  client.subscribeCodeHistory(scope => history.push(scope.repoId));
  client.code('repo', 'Fixture', { ...NOOP, onDelta: value => text.push(value) },
    undefined, 'in-place', undefined, undefined, undefined, undefined, undefined, turnId);
  socket().message(outOfOrderDeltas[0]);
  socket().message(outOfOrderDeltas[1]);
  for (let i = 0; i < 4; i++) t.mock.timers.tick(5_000);
  assert.deepEqual(text, ['A']);
  assert.deepEqual(history, ['repo']);
  const frames = socket().sent.map(line => JSON.parse(line));
  assert.equal(frames.filter(frame => frame.kind === 'code').length, 1);
  assert.deepEqual(frames.filter(frame => frame.kind === 'pull').map(frame => frame.sinceSeq), [1, 1, 1]);
});

test('a paired computer change cancels Code gap repair and old callbacks', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  socket().open();
  const text: string[] = [], history: unknown[] = [];
  client.subscribeCodeHistory(scope => history.push(scope));
  client.code('repo', 'Fixture', { ...NOOP, onDelta: value => text.push(value) },
    undefined, 'in-place', undefined, undefined, undefined, undefined, undefined, turnId);
  socket().message(outOfOrderDeltas[0]);
  socket().message(outOfOrderDeltas[1]);
  const before = client.getComputerPresence()!;
  socket().message({ ...before, computer: { ...before.computer, id: 'replacement' } });
  socket().message({ type: 'accepted', requestId: turnId, seq: 2, scope: { kind: 'code', repoId: 'repo', mode: 'in-place' } });
  socket().message(outOfOrderDeltas[3]);
  socket().message({ type: 'done', requestId: turnId, seq: 4, text: 'Finished' });
  client.pull(turnId, 1, { ...NOOP, onDelta: value => text.push(value) }, {
    computerId: before.computer!.id, repoId: 'repo', mode: 'in-place', current: () => true,
  });
  t.mock.timers.tick(15_000);
  assert.deepEqual(text, ['A']);
  assert.deepEqual(history, []);
  assert.equal(socket().sent.map(line => JSON.parse(line)).filter(frame => frame.kind === 'pull').length, 1);
});

for (const workerId of [undefined, '01900000-0000-7000-8000-000000000099']) {
  test(`cold mobile ${workerId ? 'worker' : 'Main'} recovery rebinds after returning to its computer`, async t => {
    const { client, socket } = await makeClient();
    t.after(() => client.close());
    socket().open();
    const original = client.getComputerPresence()!;
    const scope = { computerId: 'c1', repoId: 'repo', workerId, mode: workerId ? 'worktree' as const : 'in-place' as const };
    const older: string[] = [], fresh: string[] = [], history: unknown[] = [];
    client.subscribeCodeHistory(value => history.push(value));
    client.pull(turnId, 1, { ...NOOP, onDelta: value => older.push(value) }, { ...scope, current: () => true });
    socket().message({ ...original, computer: { ...original.computer, id: 'replacement' } });
    socket().message(outOfOrderDeltas[3]);
    socket().message(original);
    socket().message({ type: 'accepted', requestId: turnId, seq: 2,
      scope: { kind: 'code', repoId: 'wrong', mode: scope.mode } });
    const pulls = () => socket().sent.map(line => JSON.parse(line)).filter(frame => frame.kind === 'pull');
    const callbacks = { ...NOOP, onDelta: (value: string) => fresh.push(value) };
    client.pull(turnId, 1, callbacks, { ...scope, repoId: 'wrong', current: () => true });
    client.pull(turnId, 1, callbacks, { ...scope, current: () => false });
    assert.equal(pulls().length, 1);
    assert.equal(client.hasSubscription(turnId), false);
    assert.deepEqual(history, []);
    client.pull(turnId, 1, callbacks, { ...scope, current: () => true });
    assert.deepEqual(pulls().map(frame => [frame.targetId, frame.sinceSeq]), [[turnId, 1], [turnId, 1]]);
    socket().message(outOfOrderDeltas[3]);
    assert.deepEqual(older, []);
    assert.deepEqual(fresh, ['B']);
    assert.equal(socket().sent.some(line => JSON.parse(line).kind === 'code'), false);
  });

  test(`cold mobile ${workerId ? 'worker' : 'Main'} recovery routes a gap to its history`, async t => {
    const { client, socket } = await makeClient();
    t.after(() => client.close());
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    socket().open();
    const scope = { repoId: 'repo', workerId, mode: workerId ? 'worktree' as const : 'in-place' as const };
    const history: unknown[] = [];
    client.subscribeCodeHistory(value => history.push(value));
    let live = true;
    const code = { ...scope, computerId: 'c1', current: () => live };
    const status: string[] = [];
    client.pull(turnId, 1, { ...NOOP, onInterrupted: () => status.push('interrupted'),
      onGaveUp: () => status.push('incomplete') }, code);
    socket().message(outOfOrderDeltas[1]);
    for (let i = 0; i < 3; i++) t.mock.timers.tick(5_000);
    assert.deepEqual(history, [{ kind: 'code', ...scope }]);
    assert.deepEqual(status, ['interrupted', 'incomplete'], 'no live replay remains while history is pending');
    assert.equal(client.hasSubscription(turnId), false);
    const frames = () => socket().sent.map(line => JSON.parse(line));
    assert.deepEqual(frames().filter(frame => frame.kind === 'pull').map(frame => frame.sinceSeq), [1, 1, 1]);
    assert.equal(frames().filter(frame => frame.kind === 'code').length, 0);

    let delivered = false;
    const next = '01900000-0000-7000-8000-000000000079';
    client.pull(next, 1, { ...NOOP, onDelta: () => { delivered = true; } }, code);
    socket().message({ ...outOfOrderDeltas[1], requestId: next });
    live = false;
    socket().message({ ...outOfOrderDeltas[3], requestId: next });
    for (let i = 0; i < 3; i++) t.mock.timers.tick(5_000);
    assert.equal(delivered, false);
    assert.equal(history.length, 1);
    assert.equal(frames().filter(frame => frame.kind === 'pull' && frame.targetId === next).length, 1);
  });
}


test('saved mobile Code resolves a lost acknowledgement before any identical resend', async t => {
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  socket().open();
  let item: OutboxItem = { id: turnId, key: 'code:repo', computerId: 'c1', text: 'Original', createdAt: 0, revision: '6' };
  const make = (text: string) => makeMobileCodeRequest({ id: item.id, repoId: 'repo', prompt: text, mode: 'in-place', revision: '6' });
  let active = true, recoveries = 0;
  const history: unknown[] = [];
  client.subscribeCodeHistory(scope => history.push(scope));
  const host = {
    assertCurrent() { if (!active) throw new Error('Scope changed'); },
    async save(wire: ReturnType<typeof make>) { item = { ...item, sent: { wire } }; },
    async receipt(wire: ReturnType<typeof make>) {
      return (await client.workspaces({ action: 'delivery-status', checkout: true, repoId: wire.repoId, requestId: wire.id })).delivery;
    },
    send(wire: ReturnType<typeof make>) { client.sendCodeRequest(wire, NOOP); },
    recover(wire: ReturnType<typeof make>) {
      recoveries++;
      client.pull(wire.id, 0, NOOP, { computerId: item.computerId, repoId: wire.repoId,
        mode: 'in-place', current: () => active });
    },
  };
  const frames = () => socket().sent.map(line => JSON.parse(line));
  const codeFrames = () => sockets.flatMap(link => link.sent.map(line => JSON.parse(line))).filter(frame => frame.kind === 'code');
  const reply = (state: 'accepted' | 'missing', revision = '6') => {
    const requestId = frames().at(-1)!.id;
    assert.equal(frames().at(-1)!.command.requestId, turnId);
    socket().message({ kind: 'workspaces', requestId, snapshot: {
      workers: [], delivery: { requestId: turnId, state, revision, ...(state === 'accepted'
        ? { requestDigest: createHash('sha256').update(JSON.stringify(CodeRequestSchema.parse(item.sent!.wire))).digest('hex') }
        : {}) },
    } });
  };

  await recoverOrSendCode(item, make('Original'), '6', host);
  assert.equal(codeFrames().length, 1);
  client.forget(turnId);
  socket().drop();
  client.resumeForeground();
  client.resumeForeground();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  socket().open();
  const acknowledged = recoverOrSendCode(item, make('Changed draft'), '6', host);
  reply('accepted'); await acknowledged;
  assert.equal(recoveries, 1);
  assert.equal(codeFrames().length, 1);
  socket().message(outOfOrderDeltas[1]);
  for (let i = 0; i < 3; i++) t.mock.timers.tick(5_000);
  assert.deepEqual(history, [{ kind: 'code', repoId: 'repo', workerId: undefined, mode: 'in-place' }]);
  assert.deepEqual(frames().filter(frame => frame.kind === 'pull').map(frame => frame.sinceSeq), [0, 0, 0]);
  assert.equal(codeFrames().length, 1);

  const changed = assert.rejects(recoverOrSendCode(item, make('Changed draft'), '6', host), /safely confirm/);
  reply('missing', '7'); await changed;
  const stale = assert.rejects(recoverOrSendCode(item, make('Changed draft'), '6', host), /Scope changed/);
  active = false; reply('missing'); await stale;
  assert.equal(codeFrames().length, 1);

  active = true;
  const retry = recoverOrSendCode(item, make('Changed draft'), '6', host);
  reply('missing'); await retry;
  assert.deepEqual(codeFrames(), [codeFrames()[0], codeFrames()[0]]);
});

test('simultaneous foreground signals share one credentials lookup and late dials cannot replace it', async t => {
  let finishToken!: (token: string) => void;
  let calls = 0;
  const sockets: FakeSocket[] = [];
  const client = new LucidRoomClient({
    url: 'ws://fixture?role=phone',
    getToken: () => { calls++; return new Promise(resolve => { finishToken = resolve; }); },
    socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket as unknown as WebSocket; },
  });
  t.after(() => client.close());
  const first = client.connect();
  const lateToken = finishToken;
  for (let i = 0; i < 8; i++) client.resumeForeground();
  assert.equal(calls, 1);
  client.reconnect();
  assert.equal(calls, 2);
  lateToken('retired');
  await first;
  assert.equal(sockets.length, 0);
  finishToken('current');
  await tick();
  assert.equal(sockets.length, 1);
  sockets[0]!.open();
  assert.equal(client.getStatus(), 'open');
});

test('scoped reads upgrade off the mobile relay without claiming control or moving live Code', async t => {
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const runtime = client.getComputerPresence()!.runtime!;
  const scope = { accountId: 'fixture-account', deviceId: 'this-one', computerId: 'c1', protocol: runtime.protocol };
  const read = { id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces',
    command: { action: 'history', checkout: true, repoId: 'repo', revision: '6' } } as const;
  const value = { kind: 'workspaces' as const, requestId: read.id, snapshot: { workers: [] } };
  client.codeReadRoutes.bind(scope);
  const relay = client.readCode(read);
  assert.equal(JSON.parse(socket().sent.at(-1)!).id, read.id);
  socket().message(value);
  assert.deepEqual(await relay, { state: 'ready', value });
  client.code('repo', 'Keep working', NOOP);
  const sent = socket().sent.length;
  const accepted = await client.codeReadRoutes.probe('lan', async () => ({ state: 'ready', value: {
    scope, expiresAt: Date.now() + 5000,
    read: async input => {
      assert.deepEqual(input, read);
      return { state: 'ready', value };
    },
  } }));
  assert.equal(accepted.state, 'ready');
  assert.deepEqual(await client.readCode(read), { state: 'ready', value });
  assert.equal(socket().sent.length, sent);
  assert.equal(sockets.length, 1);
  assert.equal(client.snapshot().pending, 1);
  client.close();
  assert.equal((await client.readCode(read)).state, 'denied');
});

test('a timed-out explicit takeover cannot attach its claim to the automatic retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  let resolveTakeover!: (token: string) => void;
  let lookups = 0;
  const urls: string[] = [];
  const client = new LucidRoomClient({
    url: 'ws://fixture?role=phone',
    getToken: () => ++lookups === 1 ? new Promise(resolve => { resolveTakeover = resolve; }) : Promise.resolve('next'),
    socketFactory: url => { urls.push(url); return new FakeSocket() as unknown as WebSocket; },
  });
  t.after(() => client.close());
  client.useHere();
  t.mock.timers.tick(15_001);
  t.mock.timers.tick(2000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(lookups, 2);
  assert.deepEqual(urls, ['ws://fixture?role=phone']);

  resolveTakeover('late');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(urls.length, 1);
  client.useHere();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(urls, ['ws://fixture?role=phone', 'ws://fixture?role=phone&takeover=1']);
});

test('foreground wake coalesces a silent half-open link and recovers without resubmitting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000 });
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const first = socket();
  const id = client.ask('Keep working', NOOP);
  first.message({ type: 'delta', requestId: id, text: 'partial', seq: 1 });
  const late = first.onmessage!;
  for (let i = 0; i < 8; i++) client.resumeForeground();
  assert.equal(first.sent.filter(frame => JSON.parse(frame).t === 'ka').length, 1);
  t.mock.timers.tick(749);
  assert.equal(turn(client, id)!.state, 'streaming');
  t.mock.timers.tick(1);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  assert.equal(turn(client, id)!.state, 'lost');
  socket().open();
  late({ data: JSON.stringify({ type: 'done', requestId: id, seq: 2, text: 'old socket' }) });
  assert.equal(turn(client, id)!.state, 'lost');
  assert.equal(socket().sent.some(frame => JSON.parse(frame).kind === 'ask'), false);
});

test('foreground proof keeps the mobile socket and a failed keepalive does not wait for close', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 10_000 });
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  socket().open();
  client.resumeForeground();
  t.mock.timers.tick(100);
  socket().message({ t: 'kb' });
  t.mock.timers.tick(750);
  assert.equal(sockets.length, 1);
  socket().send = () => { throw new Error('closed pipe'); };
  t.mock.timers.tick(10_000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  socket().drop(4403);
  client.resumeForeground();
  t.mock.timers.tick(5000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
});

test('a failed foreground activity frame produces one replacement dial', async t => {
  const { client, socket, sockets } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const old = socket();
  old.message({ ...client.getComputerPresence(), automaticControl: 1 });
  old.send = () => { throw new Error('closed pipe'); };
  for (let i = 0; i < 8; i++) client.resumeForeground();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  assert.ok(old.closed);
});

test('a late binding cannot fall back to a different live pairing, and offline verified reads still work', async t => {
  const { client, socket } = await makeClient();
  t.after(() => client.close());
  socket().open();
  const runtime = client.getComputerPresence()!.runtime!;
  const scope = { accountId: 'fixture', deviceId: 'device', computerId: 'c1', protocol: runtime.protocol };
  const request = { id: '01900000-0000-7000-8000-000000000097', kind: 'workspaces',
    command: { action: 'history', checkout: true, repoId: 'repo', revision: '6' } } as const;
  const sent = socket().sent.length;
  client.codeReadRoutes.bind({ ...scope, computerId: 'other' });
  assert.equal((await client.readCode(request)).state, 'denied');
  client.codeReadRoutes.bind({ ...scope, protocol: runtime.protocol + 1 });
  assert.equal((await client.readCode(request)).state, 'denied');
  client.codeReadRoutes.bind(scope);
  socket().message({ type: 'presence', daemonConnected: true, computer: { id: 42 } });
  assert.equal((await client.readCode(request)).state, 'unavailable');
  assert.equal(socket().sent.length, sent);

  socket().drop();
  client.codeReadRoutes.bind(scope);
  const value = { kind: 'workspaces' as const, requestId: request.id, snapshot: { workers: [] } };
  await client.codeReadRoutes.probe('same-host', async () => ({
    state: 'ready', value: { scope, expiresAt: Date.now() + 5000, read: async () => ({ state: 'ready', value }) },
  }));
  assert.deepEqual(await client.readCode(request), { state: 'ready', value });
  assert.equal(socket().sent.length, sent);
});

for (const stage of ['token', 'proof'] as const) {
  for (const end of ['abort', 'timeout'] as const) {
    test(`Send ${end} during ${stage} lookup dials only as an observer`, async t => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
      let release!: (value: string) => void;
      const held = new Promise<string>(resolve => { release = resolve; });
      let proofLookups = 0;
      const urls: string[] = [];
      const sockets: FakeSocket[] = [];
      const client = new LucidRoomClient({
        url: 'ws://fixture?role=phone',
        getToken: async () => stage === 'token' ? held : 'token',
        getInstallationProof: async () => { proofLookups++; return stage === 'proof' ? held : 'proof'; },
        socketFactory: url => {
          urls.push(url);
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket as unknown as WebSocket;
        },
      });
      t.after(() => client.close());
      const controller = new AbortController();
      const rejected = assert.rejects(client.useHereForSend(controller.signal),
        end === 'abort' ? /Send cancelled/ : /Could not take control/);
      await Promise.resolve();
      assert.equal(proofLookups, stage === 'proof' ? 1 : 0);
      if (end === 'abort') controller.abort();
      else t.mock.timers.tick(10_001);
      await rejected;
      assert.deepEqual(urls, []);
      release('late-credential');
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.deepEqual(urls, ['ws://fixture?role=phone']);
      sockets[0]!.open();
      sockets[0]!.message({ ...client.getComputerPresence(), readOnly: true });
      const fresh = client.useHereForSend(new AbortController().signal);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(urls[1], 'ws://fixture?role=phone&takeover=1');
      sockets[1]!.open();
      await fresh;
    });
  }
}

test('cancelling an older Send preserves a newer takeover and ignores the old credential', async t => {
  const sockets: FakeSocket[] = [], urls: string[] = [];
  const held: ((token: string) => void)[] = [];
  let initial = true;
  const client = new LucidRoomClient({
    url: 'ws://fixture?role=phone',
    getToken: () => {
      if (!initial) return new Promise(resolve => { held.push(resolve); });
      initial = false;
      return Promise.resolve('initial');
    },
    socketFactory: url => {
      urls.push(url);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  t.after(() => client.close());
  await client.connect();
  sockets[0]!.open();
  const older = new AbortController();
  const rejected = assert.rejects(client.useHereForSend(older.signal), /Send cancelled/);
  const newer = client.useHereForSend(new AbortController().signal);
  older.abort();
  await rejected;
  held[0]!('old');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(urls.length, 1);
  held[1]!('fresh');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(urls, ['ws://fixture?role=phone', 'ws://fixture?role=phone&takeover=1']);
  sockets[1]!.open();
  await newer;
  assert.deepEqual(sockets[1]!.sent, []);
});
