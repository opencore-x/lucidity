import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error Node 22 runtime API, with Node 20 type declarations in this checkout.
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { account, CodeRequestSchema, desktopToken, RoomClient, type ClientSocket, type RoomFrame, startRelay, uuidv7, WebSocket } from '../../apps/api/test-fixtures/codeReliability.js';
import { FileDeliveryStore, type DeliveryStore } from '../../apps/desktop/src/deliveryStore.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import type { HarnessResponse, WorkspaceRun } from '../../packages/shared/src/index.js';
import { RemoteWorkbench } from '../../apps/desktop/src/workbench.js';
import { seedHistory } from './history.js';
import { report, type Mark } from './report.js';
import { assertRetryEvidence, FixtureSendChecks, scopedStatusStage, type DeliveryReceipt, type ReceiptQuery, type RetryScope } from './retryEvidence.js';
import type { DaemonProfile } from './profile.js';
import { diagnoseTurn, inspectProjection, type DurableState, type Turn } from './convergence.js';
import { assertWorkspaceIsolation, desktopPlacement } from './scope.js';
import { CrashTimeline } from './crashTimeline.js';
import { DaemonLifecycle, type BootReason, type DaemonMilestone } from './daemonLifecycle.js';

type Scenario = 'baseline' | 'drop' | 'precommit' | 'precommit-overlap' | 'ack' | 'crash' | 'stale' | 'mobile';
type Route = 'relay' | 'direct';
type Intercept = (peer: string, raw: string, forward: () => void) => boolean;

const computer = 'fixture-computer';
const identity = JSON.stringify([account, computer]);
const now = () => performance.timeOrigin + performance.now();
const plaintext = {
  available: async () => true,
  encrypt: async (text: string) => Buffer.from(text),
  decrypt: async (data: Buffer) => data.toString(),
};
const childFile = fileURLToPath(new URL('./daemon.ts', import.meta.url));

async function poll(predicate: () => boolean | Promise<boolean>, label: string) {
  const deadline = performance.now() + 12_000;
  do {
    if (await predicate()) return;
    await delay(5);
  } while (performance.now() < deadline);
  assert.fail(`Timed out waiting for ${label}`);
}

function interruptsAdmission(scenario: Scenario) {
  return scenario === 'precommit' || scenario === 'precommit-overlap';
}

async function exercise(route: Route, scenario: Scenario, lanes: number, events: number, rounds: number, sessions: boolean,
  environment: { revision: string; worktreeDirty: boolean }) {
  const root = mkdtempSync(join(tmpdir(), 'code-reliability-'));
  const marks: Mark[] = [];
  const sendChecks = new FixtureSendChecks();
  const lifecycle = new DaemonLifecycle(() => performance.now());
  const multipleMissing = process.env.LUCIDITY_FIXTURE_MULTI_MISSING === '1';
  let holdControl = false;
  let waitingFor: string | undefined;
  const until = async (predicate: () => boolean | Promise<boolean>, label: string) => {
    waitingFor = label;
    await poll(async () => {
      lifecycle.check();
      sendChecks.check();
      const ready = await predicate();
      lifecycle.check();
      sendChecks.check();
      return ready;
    }, label);
    waitingFor = undefined;
  };
  const profiling = process.env.LUCIDITY_FIXTURE_PROFILE === '1';
  const profiles: DaemonProfile[] = [];
  const turns = new Map<string, Turn>();
  const projectedAt = new Map<string, Partial<Record<'sender' | 'observer', number>>>();
  let reconnect: { ready: Set<'sender' | 'observer'>; at?: number } | undefined;
  let crashTimeline: CrashTimeline | undefined;
  const crashLanes = new Map<string, number>();
  const crashTargets = new Map<number, string>();
  const verificationReads = new Set<string>();
  let controlTurnsPendingAtDisconnect: number | null = null;
  const mark = (id: string, stage: string) => {
    marks.push({ id, stage, ms: now() });
    if (process.env.LUCIDITY_FIXTURE_TRACE === '1')
      console.error(JSON.stringify({ requestId: id, stage, monotonicMs: performance.now() }));
  };
  const count = (id: string, stage: string) => marks.filter(m => m.id === id && m.stage === stage).length;
  const idsByPrompt = new Map<string, string>();
  const requests = new Map<string, RetryScope & { body: string }>();
  const deliveryErrors = new Map<string, string>();
  const statusQueries = new Map<string, ReceiptQuery>();
  const historyReads = new Map<string, string>();
  const muted = new Set<string>();
  const deferredAckHistory: (() => void)[] = [];
  let heldScope: { workerId: string; requestId: string } | undefined;
  let delayed: (() => void) | undefined;
  let child: ReturnType<typeof fork> | undefined;
  let armedWorkerId: string | undefined;
  let exited: Promise<void> | undefined;
  let relay: Awaited<ReturnType<typeof startRelay>> | undefined;
  let sender: ReturnType<typeof desktop> | undefined;
  let observer: ReturnType<typeof desktop> | undefined;
  let db: DatabaseSync | undefined;
  let seeded = 0;
  let mobileIn: Intercept | undefined;
  let mobileOut: Intercept | undefined;
  const repo = join(root, 'repo');
  const turnDir = join(root, 'turns');
  const outbox = new FileDeliveryStore(join(root, 'sender'), plaintext);
  const store: DeliveryStore = {
    list: key => outbox.list(key),
    remove: (key, id) => outbox.remove(key, id),
    async put(delivery) {
      await outbox.put(delivery);
      if (delivery.request.kind === 'code') {
        const id = delivery.request.id;
        idsByPrompt.set(delivery.request.prompt, id);
        if (delivery.error) deliveryErrors.set(id, delivery.error);
        mark(id, 'saved');
      }
    },
  };

  function desktop(deviceId: 'sender' | 'observer') {
    const client = new RoomClient({
      url: relay!.room, deviceId, automaticControl: deviceId === 'sender',
      socket(url) {
        const socket: ClientSocket = new WebSocket(url, { headers: { Authorization: `Bearer ${desktopToken}` } });
        if (deviceId === 'observer') return socket;
        const send = socket.send.bind(socket);
        socket.send = raw => {
          const wire = JSON.parse(raw);
          const request = wire.request ?? wire;
          if (request.kind !== 'code') return send(raw);
          const id: string = request.id;
          const canonical = sendChecks.run(() => {
            const parsed = CodeRequestSchema.parse(request);
            const body = JSON.stringify(parsed);
            const saved = requests.get(id);
            if (saved) {
              assert.equal(body, saved.body, 'a retry must preserve the entire request');
              assertRetryEvidence(marks, id);
            } else requests.set(id, { id, repoId: parsed.repoId, workerId: parsed.workerId,
              expectedConversationRevision: parsed.expectedConversationRevision, body });
            mark(id, 'attempt');
            if (scenario === 'drop' && !saved) {
              assert.equal(savedRun(id), undefined, 'the dropped send must leave no SQLite run');
              mark(id, 'dropped');
              return;
            }
            return body;
          });
          if (canonical === undefined) return;
          if (scenario === 'ack') muted.add(id);
          if (route === 'direct') relay!.direct(canonical);
          else send(raw);
        };
        return socket;
      },
      requestId: uuidv7, retryMs: 30,
      requestTimeoutMs: 8_000,
    });
    const bench = new RemoteWorkbench({
      client, subscribe: listener => client.subscribe(listener),
      get view(): ConnectionView {
        const presence = client.presence;
        return { auth: 'signed-in', connected: client.connected,
          presence: holdControl && deviceId === 'sender' && presence ? { ...presence, readOnly: true } : presence,
          // DesktopConnection waits for the runtime announcement before starting work.
          workReady: !presence?.daemonConnected || !!presence.runtime,
          account: { id: account, name: 'Fixture', email: 'fixture@example.invalid' } };
      },
    }, event => {
      if (event.type !== 'snapshot') return;
      if (reconnect) {
        for (const turn of turns.values()) {
          const projected = projectedAt.get(turn.requestId) ?? {};
          if (projected[deviceId] !== undefined) continue;
          const workspace = event.snapshot.workspaces.find(row => row.id === turn.workspaceId);
          if (inspectProjection(workspace, turn, scenario === 'crash').converged) {
            projected[deviceId] = now();
            projectedAt.set(turn.requestId, projected);
            const lane = workspace?.workerId ? crashLanes.get(workspace.workerId) : undefined;
            if (lane !== undefined && crashTargets.get(lane) === turn.requestId) crashTimeline?.projection(deviceId, lane);
          }
        }
      }
      for (const workspace of event.snapshot.workspaces) {
        for (const message of workspace.messages) {
          if (message.role !== 'assistant' || message.text !== 'Fixture reply') continue;
          const id = message.id.split(':')[0]!;
          const stage = message.live ? `${deviceId}Delta` : `${deviceId}Terminal`;
          if (requests.has(id) && count(id, stage) === 0) mark(id, stage);
        }
      }
    }, () => true, { store: deviceId === 'sender' ? store : undefined, retryMs: 250 });
    client.subscribe(event => {
      if (!reconnect || reconnect.ready.has(deviceId) || event.type !== 'connection' ||
          !event.presence?.daemonConnected || !event.presence.runtime) return;
      reconnect.ready.add(deviceId);
      crashTimeline?.ready(deviceId);
      if (reconnect.ready.size === 2) reconnect.at = now();
    });
    client.start();
    return { client, bench, close() { bench.close(); client.close(); } };
  }

  function boot(reason: BootReason) {
    const generation = lifecycle.boot(reason);
    const daemon = child = fork(childFile, [root, relay!.api], { env: {
      LUCIDITY_FIXTURE_LIFECYCLE: '1',
      LUCIDITY_FIXTURE_PROFILE: profiling ? '1' : undefined,
      LUCIDITY_MOBILE_REGRESSION: scenario === 'mobile' ? '1' : undefined,
      PATH: process.env.PATH, HOME: root, USERPROFILE: root, TMPDIR: root,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    daemon.once('spawn', () => lifecycle.record({ stage: 'spawn' }, generation));
    exited = new Promise(resolve => {
      daemon.once('exit', (code, signal) => { lifecycle.exited(generation, code, signal); resolve(); });
      daemon.once('error', (error: NodeJS.ErrnoException) => {
        lifecycle.error(generation, error.code ?? 'unknown');
        if (!daemon.pid) resolve();
      });
    });
    daemon.on('message', (value: Mark | { armedWorkerId: string } | { profile: DaemonProfile } |
      { milestone: DaemonMilestone; childMs: number }) => {
      if ('armedWorkerId' in value) armedWorkerId = value.armedWorkerId;
      else if ('profile' in value) profiles.push(value.profile);
      else if ('milestone' in value) lifecycle.record({ stage: value.milestone, childMs: value.childMs }, generation);
      else {
        marks.push(value);
        if (process.env.LUCIDITY_FIXTURE_TRACE === '1')
          console.error(JSON.stringify({ requestId: value.id, stage: value.stage, monotonicMs: value.ms - (value.originMs ?? performance.timeOrigin) }));
      }
    });
  }

  async function stop(signal?: NodeJS.Signals) {
    if (!child) return;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (signal) {
        lifecycle.stopRequested(signal);
        child.kill(signal);
      } else if (child.connected) {
        lifecycle.stopRequested(null);
        child.send({ shutdown: true });
      }
    }
    await exited;
    child = undefined;
  }

  const savedRun = (id: string) => db!.prepare('SELECT command, terminal FROM runs WHERE id = ?').get(id) as
    { command: string; terminal: string | null } | undefined;
  async function history(peer: ReturnType<typeof desktop>, workerId: string): Promise<HarnessResponse> {
    const id = uuidv7();
    if (crashTimeline) verificationReads.add(id);
    try { return await peer.client.request({
      id, kind: 'workspaces', command: { action: 'history', repoId: 'fixture-repo', workerId },
    }); } finally { verificationReads.delete(id); }
  }
  function desktopScopeAudit(workerIds: string[], expected: ReadonlyMap<string, string | null>) {
    return [sender!, observer!].reduce((checks, { bench }) => checks + assertWorkspaceIsolation(
      workerIds.map(worker => {
        const row = bench.snapshot.workspaces.find(workspace => workspace.workerId === worker);
        assert.ok(row, 'scope audit requires every real worktree on both Desktop peers');
        return desktopPlacement(worker, row.messages, row.reviewRequestId);
      }), expected), 0);
  }

  try {
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: {
      PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    } });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture');
    relay = await startRelay((peer, raw, forward) => {
      if (mobileIn?.(peer, raw, forward)) return;
      const wire = JSON.parse(raw);
      if (peer === 'daemon' && wire.type === 'computer_hello') lifecycle.record({ stage: 'hello' });
      const request = wire.request ?? wire;
      if (crashTimeline && (peer === 'sender' || peer === 'observer') &&
          request.kind === 'workspaces' && request.command.action === 'history') {
        const lane = crashLanes.get(request.command.workerId);
        if (lane !== undefined) crashTimeline.request(peer, request.id, lane,
          verificationReads.has(request.id) ? 'verification' : 'workbench');
      }
      if (peer === 'observer' && request.kind === 'workspaces' && request.command.action === 'history') {
        historyReads.set(request.id, request.command.workerId);
      }
      if (peer === 'sender' && request.kind === 'workspaces' && request.command.action === 'delivery-status') {
        statusQueries.set(request.id, request.command);
        mark(request.command.requestId, 'statusCheck');
      }
      if (peer === 'sender' && request.kind === 'code') mark(request.id, 'relayIngress');
      forward();
    }, (peer, raw, forward) => {
      if (mobileOut?.(peer, raw, forward)) return;
      const frame: RoomFrame = JSON.parse(raw);
      if (frame.type === 'presence' && frame.daemonConnected === true && (peer === 'sender' || peer === 'observer' || peer === 'mobile'))
        lifecycle.record({ stage: 'presence', peer, runtime: !!frame.runtime });
      if (peer === 'daemon' && frame.kind === 'code' && typeof frame.id === 'string') mark(frame.id, 'relayForward');
      const id = frame.requestId;
      if (typeof id !== 'string') return forward();
      if (crashTimeline && (peer === 'sender' || peer === 'observer') &&
          (frame.kind === 'workspaces' || frame.type === 'error')) {
        const snapshot = frame.snapshot as { runs?: { requestId: string; terminated: boolean }[] } | undefined;
        crashTimeline.response(peer, id, lane => frame.kind !== 'workspaces' ? 'error' :
          snapshot?.runs?.some(run => run.terminated && run.requestId === crashTargets.get(lane)) ? 'terminal' : 'no-terminal');
      }
      if (peer === 'observer' && historyReads.has(id)) {
        const workerId = historyReads.get(id);
        historyReads.delete(id);
        const snapshot = frame.snapshot as { runs?: { requestId: string; terminated: boolean }[] } | undefined;
        if (heldScope && workerId === heldScope.workerId &&
            snapshot?.runs?.some(run => run.requestId === heldScope!.requestId && !run.terminated)) {
          mark(heldScope.requestId, 'staleCaptured');
          heldScope = undefined;
          delayed = forward;
          return;
        }
      }
      if (peer === 'sender' && muted.has(id)) {
        if (frame.type === 'accepted') {
          assert.ok(savedRun(id), 'acknowledgement loss must happen after SQLite commit');
          mark(id, 'lostAck');
        }
        mark(id, 'muted');
        return;
      }
      const query = statusQueries.get(id);
      if (peer === 'sender' && query) {
        statusQueries.delete(id);
        if (frame.kind === 'workspaces') {
          const target = query.requestId;
          const snapshot = frame.snapshot as { delivery?: DeliveryReceipt } | undefined;
          const stage = scopedStatusStage(requests.get(target), query, snapshot?.delivery);
          mark(target, stage);
          if (multipleMissing && stage === 'statusMissing' && count(target, 'beforeCommitPaused')) {
            // Only the sender's Workbench view changes. The real daemon and relay still
            // generate and forward the scoped receipts under the real controller grant.
            const missing = count(target, 'statusMissing');
            holdControl = missing === 1;
            if (missing === 1 || missing === 2) mark(target, holdControl ? 'fixtureControlHeld' : 'fixtureControlRestored');
          }
        }
      }
      if (scenario === 'ack' && peer === 'sender' && frame.kind === 'workspaces') {
        // History is also valid acceptance evidence. Hold only snapshots with a
        // muted turn until the status path under test has confirmed that receipt.
        const snapshot = frame.snapshot as { runs?: { requestId: string }[] } | undefined;
        const blocked = snapshot?.runs?.find(run => muted.has(run.requestId) && count(run.requestId, 'statusAccepted') === 0);
        if (blocked) {
          mark(blocked.requestId, 'ackHistoryDeferred');
          deferredAckHistory.push(forward);
          return;
        }
      }
      if (requests.has(id) && frame.type === 'accepted') mark(id, `${peer}Ack`);
      forward();
    });
    boot('initial');
    sender = desktop('sender');
    await until(() => sender!.client.presence?.readOnly === false &&
      sender!.client.presence.runtime?.features.includes('durable-delivery') === true, 'controller presence');
    observer = desktop('observer');
    await until(() => observer!.client.presence?.daemonConnected === true &&
      observer!.client.presence.readOnly === true, 'read-only observer presence');
    const workerIds = Array.from({ length: lanes }, () => uuidv7());
    if (scenario === 'crash') workerIds.forEach((worker, lane) => crashLanes.set(worker, lane));
    for (const workerId of workerIds) {
      const response = await sender.client.request({
        id: uuidv7(), kind: 'workspaces', command: { action: 'create', repoId: 'fixture-repo', workerId, title: 'Fixture' },
      });
      assert.equal(response.kind, 'workspaces');
      assert.ok(response.snapshot.workers.some(worker => worker.workerId === workerId && worker.state === 'ready'));
    }
    db = new DatabaseSync(join(turnDir, 'runtime.sqlite'));
    if (events) {
      sender.close();
      observer.close();
      await stop();
      seeded = seedHistory(db, workerIds, events, sessions);
      boot('history-seed');
      sender = desktop('sender');
      await until(() => sender!.client.presence?.daemonConnected === true &&
        sender!.client.presence.runtime?.features.includes('durable-delivery') === true, 'controller after history seed');
      observer = desktop('observer');
      await until(() => observer!.client.presence?.daemonConnected === true &&
        observer!.client.presence.readOnly === true, 'observer after history seed');
    }
    const started = now();
    if (scenario === 'mobile') {
      const { exerciseMobile } = await import('./mobileIntegrated.js');
      const mobile = await exerciseMobile({
        api: relay.api, root, workers: workerIds, mark, count, wait: until, durable: savedRun,
        assertRetryEvidence: id => assertRetryEvidence(marks, id),
        acceptedEvents: id => Number(db!.prepare("SELECT count(*) AS n FROM events WHERE run_id=? AND json_extract(frame, '$.type')='accepted'").get(id)?.n),
        release: ids => child!.send({ release: ids }),
        stopDaemon: () => stop('SIGKILL'), bootDaemon: () => boot('mobile-crash'),
        desktopOffline: () => observer!.client.presence?.daemonConnected === false,
        intercept(inbound, outbound) { mobileIn = inbound; mobileOut = outbound; },
        desktopScopeAudit: expected => desktopScopeAudit(workerIds, expected),
        async prepareObservers() {
          await Promise.all([sender!, observer!].map(async peer => {
            await peer.bench.refresh();
            for (const workerId of workerIds) {
              const workspace = peer.bench.snapshot.workspaces.find(row => row.workerId === workerId);
              assert.ok(workspace);
              await peer.bench.call('activate', { workspaceId: workspace.id });
            }
          }));
        },
        async submitDesktop(worker, prompt) {
          const workspace = sender!.bench.snapshot.workspaces.find(row => row.workerId === worker);
          assert.ok(workspace);
          const ms = now();
          await sender!.bench.call('send', { workspaceId: workspace.id, text: prompt });
          const id = idsByPrompt.get(prompt);
          assert.ok(id);
          marks.push({ id, stage: 'submit', ms });
          return id;
        },
        async desktopHistory(worker, id) {
          const response = await history(observer!, worker);
          assert.equal(response.kind, 'workspaces');
          return response.snapshot.runs?.find(run => run.requestId === id);
        },
        desktopProjected(worker, id, prompt, review) {
          const rows = observer!.bench.snapshot.workspaces;
          const workspace = rows.find(row => row.workerId === worker);
          assert.ok(!rows.some(row => row.workerId !== worker &&
            row.messages.some(message => message.id === `${id}:user` || message.id === `${id}:reply`)));
          return inspectProjection(workspace, { requestId: id, workspaceId: workspace?.id ?? '', prompt }, review).converged;
        },
      });
      const elapsedMs = Math.round(now() - started);
      if (profiling) await stop();
      lifecycle.check();
      sendChecks.check();
      return { ...report(marks, { route, scenario, lanes, seeded, elapsedMs, lifecycle: lifecycle.snapshot() }), ...mobile };
    }
    for (let round = 0; round < rounds; round++) {
      await Promise.all([sender.bench.refresh(), observer.bench.refresh()]);
      const workspaceIds = workerIds.map(workerId => {
        const workspace = sender!.bench.snapshot.workspaces.find(row => row.workerId === workerId);
        assert.ok(workspace, `Missing workspace ${workerId}`);
        return workspace.id;
      });
      for (const workspaceId of workspaceIds) {
        await sender.bench.call('activate', { workspaceId });
        await observer.bench.call('activate', { workspaceId });
      }
      const prompts = workspaceIds.map((_, lane) => `Synthetic turn ${round + 1}/${lane + 1}`);
      async function submit(indices: number[]) {
        return Promise.all(indices.map(async index => {
          const prompt = prompts[index]!;
          const submitted = now();
          await sender!.bench.call('send', { workspaceId: workspaceIds[index], text: prompt });
          const id = idsByPrompt.get(prompt);
          assert.ok(id, 'The workbench must persist each prompt');
          turns.set(id, { requestId: id, workspaceId: workspaceIds[index]!, prompt });
          marks.push({ id, stage: 'submit', ms: submitted });
          return id;
        }));
      }

      function bothProjectOutcome(id: string, index: number) {
        return [sender!, observer!].every(peer => {
          const workspace = peer.bench.snapshot.workspaces.find(row => row.id === workspaceIds[index]);
          return inspectProjection(workspace, turns.get(id)!, scenario === 'crash').converged;
        });
      }

      const indices = workspaceIds.map((_, index) => index);
      const ids = await submit(interruptsAdmission(scenario) ? indices.slice(0, -1) : indices);
      if (interruptsAdmission(scenario)) {
        // The overlap probe leaves the already-committed controls' projections free to race the disconnect.
        if (ids.length) {
          await until(() => ids.every(id => count(id, 'deltaSaved') === 1), 'deltas on the control lanes');
          child!.send({ release: ids });
          await until(() => ids.every(id => savedRun(id)?.terminal), 'terminal receipts on the control lanes');
          if (scenario === 'precommit') {
            await until(() => ids.every(bothProjectOutcome), 'both clients project the control lanes before the fault');
          }
          await until(async () => (await outbox.list(identity)).length === 0, 'control lanes clear the outbox');
        }
        const workerId = workerIds.at(-1)!;
        child!.send({ pauseBeforeCommitWorkerId: workerId });
        await until(() => armedWorkerId === workerId, 'the daemon arms the admission pause');
        const [id] = await submit([indices.at(-1)!]);
        assert.ok(id);
        ids.push(id);
        await until(() => count(id, 'beforeCommitPaused') === 1, 'relay delivery reaches the daemon admission pause');

        assert.equal(count(id, 'relayIngress'), 1);
        assert.equal(count(id, 'relayForward'), 1);
        assert.equal(count(id, 'acceptBegin'), 1);
        assert.equal(count(id, 'commit'), 0);
        assert.equal(count(id, 'provider'), 0);
        function assertUncommitted() {
          assert.equal(savedRun(id!), undefined, 'there must be no durable run for the interrupted admission');
          assert.equal(db!.prepare('SELECT 1 FROM events WHERE run_id=?').get(id), undefined);
          assert.equal(db!.prepare("SELECT 1 FROM records WHERE bucket='queue' AND id=?").get(id), undefined);
        }
        assertUncommitted();
        const interrupted = child!;
        controlTurnsPendingAtDisconnect = ids.slice(0, -1).filter((control, index) => !bothProjectOutcome(control, index)).length;
        await stop('SIGKILL');
        assert.equal(interrupted.signalCode, 'SIGKILL');
        assertUncommitted();
        await until(() => sender!.client.presence?.daemonConnected === false &&
          observer!.client.presence?.daemonConnected === false, 'both clients see the daemon disconnect');
        assert.deepEqual((await outbox.list(identity)).map(item => item.request.id), [id]);
        reconnect = { ready: new Set() };
        boot('precommit');
      }
      if (scenario === 'drop') {
        await until(() => ids.every(id => count(id, 'dropped') === 1), 'dropped first sends');
        sender.close();
        assert.deepEqual((await outbox.list(identity)).map(item => item.request.id).sort(), [...ids].sort(),
          'the dropped sends survive closing Desktop');
        reconnect = { ready: new Set(['observer']) };
        sender = desktop('sender');
      }
      await until(() => ids.every(id => {
        assert.equal(deliveryErrors.get(id), undefined, `Desktop keeps delivery ${id} for attention`);
        return count(id, 'deltaSaved') === 1;
      }), 'one fake provider delta per lane');
      if (scenario === 'ack') {
        await until(() => ids.every(id => count(id, 'lostAck') > 0), 'post-commit frame loss');
        await until(() => ids.every(id => count(id, 'statusAccepted') > 0), 'matching accepted receipts after acknowledgement loss');
        await until(async () => (await outbox.list(identity)).length === 0, 'accepted status settles the outbox');
        for (const resume of deferredAckHistory.splice(0)) resume();
      }
      if (scenario === 'stale') {
        heldScope = { workerId: workerIds.at(-1)!, requestId: ids.at(-1)! };
        const opening = observer.bench.call('activate', { workspaceId: workspaceIds.at(-1) });
        await until(() => Boolean(delayed), 'a held history response');
        child!.send({ release: ids });
        await until(() => ids.every(id => savedRun(id)?.terminal), 'terminal commits before stale history is released');
        await until(() => count(ids.at(-1)!, 'observerTerminal') === 1, 'observer first projects live completion');
        delayed!();
        delayed = undefined;
        await opening;
        const outcome = observer.bench.snapshot.workspaces.find(workspace => workspace.id === workspaceIds.at(-1));
        assert.ok(outcome?.messages.some(message => message.id === `${ids.at(-1)}:reply` && !message.live),
          'stale history must not regress an already-projected terminal reply');
      } else if (scenario === 'crash') {
        ids.forEach((id, lane) => crashTargets.set(lane, id));
        crashTimeline = new CrashTimeline(() => performance.now());
        await stop('SIGKILL');
        assert.ok(ids.every(id => savedRun(id)?.terminal === null), 'the provider was interrupted with no terminal receipt');
        await until(() => sender!.client.presence?.daemonConnected === false &&
          observer!.client.presence?.daemonConnected === false, 'both clients see crash disconnect');
        reconnect = { ready: new Set() };
        crashTimeline.restarting();
        boot('crash');
      } else child!.send({ release: ids });

      await until(() => ids.every(id => savedRun(id)?.terminal), 'durable terminal receipts');
      await until(async () => (await outbox.list(identity)).length === 0, 'outbox clears after acceptance');
      for (let index = 0; index < ids.length; index++) {
        const id = ids[index]!;
        const terminal = JSON.parse(savedRun(id)!.terminal!);
        const interruptedAdmission = interruptsAdmission(scenario) && index === ids.length - 1;
        const retried = scenario === 'drop' || interruptedAdmission;
        assert.equal(count(id, 'attempt'), retried ? 2 : 1);
        if (retried) assertRetryEvidence(marks, id, marks.findLastIndex(mark => mark.id === id && mark.stage === 'attempt'));
        if (interruptedAdmission) {
          assert.equal(count(id, 'acceptBegin'), 2);
          if (multipleMissing) {
            assert.equal(count(id, 'fixtureControlHeld'), 1);
            assert.equal(count(id, 'fixtureControlRestored'), 1);
          }
        }
        assert.equal(count(id, 'provider'), 1);
        assert.equal(count(id, 'commit'), 1);
        for (const stage of ['relayIngress', 'relayForward']) {
          assert.equal(count(id, stage), route === 'relay' ? (interruptedAdmission ? 2 : 1) : 0);
        }
        assert.equal(JSON.stringify(CodeRequestSchema.parse(JSON.parse(savedRun(id)!.command))), requests.get(id)?.body);
        const accepted = db.prepare("SELECT count(*) AS count FROM events WHERE run_id=? AND json_extract(frame, '$.type')='accepted'").get(id);
        assert.equal(accepted?.count, 1);
        assert.equal(scenario === 'crash' ? terminal.code : terminal.type,
          scenario === 'crash' ? 'interrupted_unknown' : 'done');
        mark(id, scenario === 'crash' ? 'reviewRequired' : 'completed');
        await until(() => bothProjectOutcome(id, index), `both workbenches project the terminal outcome for ${id}`);
        const [a, b]: [HarnessResponse, HarnessResponse] = await Promise.all([history(sender, workerIds[index]!), history(observer, workerIds[index]!)]);
        assert.equal(a.kind, 'workspaces');
        assert.equal(b.kind, 'workspaces');
        const fromSender: WorkspaceRun | undefined = a.snapshot.runs?.find(run => run.requestId === id);
        const fromObserver: WorkspaceRun | undefined = b.snapshot.runs?.find(run => run.requestId === id);
        assert.ok(fromSender?.terminated);
        assert.equal(fromSender.prompt, prompts[index]);
        assert.deepEqual(fromObserver, fromSender, 'both clients must converge on the same canonical run');
      }
    }
    const recovered = [...turns.keys()].filter(id => scenario === 'crash' || scenario === 'drop' ||
      (interruptsAdmission(scenario) && count(id, 'beforeCommitPaused') === 1));
    if (recovered.length) await until(() => reconnect?.at !== undefined &&
      recovered.every(id => projectedAt.get(id)?.sender !== undefined && projectedAt.get(id)?.observer !== undefined),
    'the debounced Desktop snapshots after reconnect');
    const convergence = recovered.map(id => {
      const projection = projectedAt.get(id);
      assert.ok(reconnect?.at !== undefined && projection?.sender !== undefined && projection.observer !== undefined,
        'reconnect and both terminal projections must be observed');
      const senderMs = Math.max(0, projection.sender - reconnect.at);
      const observerMs = Math.max(0, projection.observer - reconnect.at);
      return { scenario, ms: Math.max(senderMs, observerMs), senderMs, observerMs };
    });
    const elapsedMs = Math.round(now() - started);
    const expectedScopes = new Map([...turns.values()].map(turn => {
      const workerId = sender!.bench.snapshot.workspaces.find(row => row.id === turn.workspaceId)?.workerId;
      assert.ok(workerId);
      return [turn.requestId, workerId];
    }));
    const desktopSnapshotAbsenceChecks = desktopScopeAudit(workerIds, expectedScopes);
    sendChecks.check();
    if (profiling) await stop();
    lifecycle.check();
    return report(marks, { route, scenario, lanes, seeded, sessions: seeded ? sessions : null, rounds,
      controlTurnsPendingAtDisconnect, elapsedMs, convergence, desktopSnapshotAbsenceChecks, multipleMissing, lifecycle: lifecycle.snapshot(),
      ...(crashTimeline ? { crashTimeline: crashTimeline.snapshot() } : {}), ...(profiling ? { profiles } : {}) });
  } catch (error) {
    const trace = marks.map(({ id, stage, ms, originMs, process: participant }) => ({
      requestId: id,
      stage,
      process: participant ?? 'driver',
      monotonicMs: ms - (originMs ?? performance.timeOrigin),
    }));
    let diagnostics: ReturnType<typeof diagnoseTurn>[] | undefined;
    try {
      const views = { sender: sender?.bench.snapshot, observer: observer?.bench.snapshot };
      const state = db?.prepare(`SELECT state, cursor AS eventCursor, json_extract(terminal, '$.type') AS terminalType,
        json_extract(terminal, '$.code') AS terminalCode FROM runs WHERE id = ?`);
      diagnostics = [...turns.values()].map(turn => diagnoseTurn(turn, views, scenario === 'crash', marks,
        (state?.get(turn.requestId) as DurableState | undefined) ?? null));
    } catch {
      // Preserve the fixture error if reading diagnostic snapshots or SQLite fails.
    }
    if (profiling) await stop();
    console.error(JSON.stringify({ environment, route, scenario, lanes, events, controlTurnsPendingAtDisconnect, waitingFor, lifecycle: lifecycle.snapshot(),
      ...(profiling ? { profiles } : {}),
      ...(crashTimeline ? { crashTimeline: crashTimeline.snapshot() } : {}),
      diagnostics: diagnostics ?? null, trace }));
    sendChecks.check();
    throw error;
  } finally {
    sender?.close();
    observer?.close();
    await stop('SIGKILL');
    db?.close();
    await relay?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const scenario = (process.argv[2] ?? 'baseline') as Scenario;
  const route = (process.argv[3] ?? 'relay') as Route;
  const lanes = Number(process.argv[4] ?? 1);
  const events = Number(process.argv[5] ?? 0);
  const rounds = Number(process.argv[6] ?? 1);
  const seedProfile = process.argv[7] ?? 'with-sessions';
  assert.ok(['with-sessions', 'sessionless'].includes(seedProfile));
  assert.ok(['baseline', 'drop', 'precommit', 'precommit-overlap', 'ack', 'crash', 'stale', 'mobile'].includes(scenario));
  assert.ok(['relay', 'direct'].includes(route));
  assert.ok(!interruptsAdmission(scenario) || route === 'relay', 'Pre-commit disconnect requires real relay forwarding');
  assert.ok(process.env.LUCIDITY_FIXTURE_MULTI_MISSING !== '1' || interruptsAdmission(scenario),
    'The controlled multiple-receipt probe requires pre-commit interruption');
  assert.ok(scenario !== 'mobile' || route === 'relay', 'Mobile regression requires real relay forwarding');
  assert.ok([1, 8].includes(lanes));
  assert.ok(Number.isSafeInteger(events) && events >= 0 && events <= 1_000_000);
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 50);
  assert.ok(scenario === 'baseline' || rounds === 1, 'Run fault scenarios in fresh fixtures');
  const environment = { node: process.version, sqlite: process.versions.sqlite, platform: platform(), arch: arch(),
    kernel: release(), cpu: cpus()[0]?.model, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    worktreeDirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) };
  const result = await exercise(route, scenario, lanes, events, rounds, seedProfile === 'with-sessions', environment);
  console.log(JSON.stringify({ environment, ...result }, null, 2));
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
