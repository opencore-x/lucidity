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
import { report, statusStage, type Mark } from './report.js';
import type { DaemonProfile } from './profile.js';
import { diagnoseTurn, inspectProjection, type DurableState, type Turn } from './convergence.js';

type Scenario = 'baseline' | 'drop' | 'precommit' | 'precommit-overlap' | 'ack' | 'crash' | 'stale';
type Route = 'relay' | 'direct';

const computer = 'fixture-computer';
const identity = JSON.stringify([account, computer]);
const now = () => performance.timeOrigin + performance.now();
const plaintext = {
  available: async () => true,
  encrypt: async (text: string) => Buffer.from(text),
  decrypt: async (data: Buffer) => data.toString(),
};
const childFile = fileURLToPath(new URL('./daemon.ts', import.meta.url));

async function until(predicate: () => boolean | Promise<boolean>, label: string) {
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
  const profiling = process.env.LUCIDITY_FIXTURE_PROFILE === '1';
  const profiles: DaemonProfile[] = [];
  const turns = new Map<string, Turn>();
  let controlTurnsPendingAtDisconnect: number | null = null;
  const mark = (id: string, stage: string) => marks.push({ id, stage, ms: now() });
  const count = (id: string, stage: string) => marks.filter(m => m.id === id && m.stage === stage).length;
  const idsByPrompt = new Map<string, string>();
  const requests = new Map<string, string>();
  const deliveryErrors = new Map<string, string>();
  const statusQueries = new Map<string, string>();
  const historyReads = new Map<string, string>();
  const muted = new Set<string>();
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
          if (interruptsAdmission(scenario) && count(id, 'beforeCommitPaused')) {
            assert.equal(count(id, 'statusMissing'), 1, 'the sender must see an explicit missing receipt before retrying');
          }
          mark(id, 'attempt');
          const canonical = JSON.stringify(CodeRequestSchema.parse(request));
          if (requests.has(id)) assert.equal(canonical, requests.get(id), 'a retry must preserve the entire request');
          else requests.set(id, canonical);
          if (scenario === 'drop' && count(id, 'attempt') === 1) {
            assert.equal(savedRun(id), undefined, 'the dropped send must leave no SQLite run');
            mark(id, 'dropped');
            return;
          }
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
        return { auth: 'signed-in', connected: client.connected, presence,
          // DesktopConnection waits for the runtime announcement before starting work.
          workReady: !presence?.daemonConnected || !!presence.runtime,
          account: { id: account, name: 'Fixture', email: 'fixture@example.invalid' } };
      },
    }, event => {
      if (event.type !== 'snapshot') return;
      for (const workspace of event.snapshot.workspaces) {
        for (const message of workspace.messages) {
          if (message.role !== 'assistant' || message.text !== 'Fixture reply') continue;
          const id = message.id.split(':')[0]!;
          const stage = message.live ? `${deviceId}Delta` : `${deviceId}Terminal`;
          if (requests.has(id) && count(id, stage) === 0) mark(id, stage);
        }
      }
    }, () => true, { store: deviceId === 'sender' ? store : undefined, retryMs: 250 });
    client.start();
    return { client, bench, close() { bench.close(); client.close(); } };
  }

  function boot() {
    child = fork(childFile, [root, relay!.api], { env: {
      LUCIDITY_FIXTURE_PROFILE: profiling ? '1' : undefined,
      PATH: process.env.PATH, HOME: root, USERPROFILE: root, TMPDIR: root,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    exited = new Promise(resolve => child!.once('exit', () => resolve()));
    child.on('message', (value: Mark | { armedWorkerId: string } | { profile: DaemonProfile }) => {
      if ('armedWorkerId' in value) armedWorkerId = value.armedWorkerId;
      else if ('profile' in value) profiles.push(value.profile);
      else marks.push(value);
    });
  }

  async function stop(signal?: NodeJS.Signals) {
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) {
      if (signal) child.kill(signal);
      else if (child.connected) child.send({ shutdown: true });
    }
    await exited;
    child = undefined;
  }

  const savedRun = (id: string) => db!.prepare('SELECT command, terminal FROM runs WHERE id = ?').get(id) as
    { command: string; terminal: string | null } | undefined;
  const history = (peer: ReturnType<typeof desktop>, workerId: string): Promise<HarnessResponse> => peer.client.request({
    id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'fixture-repo', workerId },
  });

  try {
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: {
      PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    } });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture');
    relay = await startRelay((peer, raw, forward) => {
      const wire = JSON.parse(raw);
      const request = wire.request ?? wire;
      if (peer === 'observer' && request.kind === 'workspaces' && request.command.action === 'history') {
        historyReads.set(request.id, request.command.workerId);
      }
      if (peer === 'sender' && request.kind === 'workspaces' && request.command.action === 'delivery-status') {
        statusQueries.set(request.id, request.command.requestId);
        mark(request.command.requestId, 'statusCheck');
      }
      if (peer === 'sender' && request.kind === 'code') mark(request.id, 'relayIngress');
      forward();
    }, (peer, raw, forward) => {
      const frame: RoomFrame = JSON.parse(raw);
      if (peer === 'daemon' && frame.kind === 'code' && typeof frame.id === 'string') mark(frame.id, 'relayForward');
      const id = frame.requestId;
      if (typeof id !== 'string') return forward();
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
      const target = statusQueries.get(id);
      if (peer === 'sender' && target && frame.kind === 'workspaces') {
        const snapshot = frame.snapshot as { delivery?: { requestId?: unknown; state?: unknown } } | undefined;
        mark(target, statusStage(target, snapshot?.delivery));
        statusQueries.delete(id);
      }
      if (requests.has(id) && frame.type === 'accepted') mark(id, `${peer}Ack`);
      forward();
    });
    boot();
    sender = desktop('sender');
    await until(() => sender!.client.presence?.readOnly === false &&
      sender!.client.presence.runtime?.features.includes('durable-delivery') === true, 'controller presence');
    observer = desktop('observer');
    await until(() => observer!.client.presence?.daemonConnected === true &&
      observer!.client.presence.readOnly === true, 'read-only observer presence');
    const workerIds = Array.from({ length: lanes }, () => uuidv7());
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
      boot();
      sender = desktop('sender');
      await until(() => sender!.client.presence?.daemonConnected === true &&
        sender!.client.presence.runtime?.features.includes('durable-delivery') === true, 'controller after history seed');
      observer = desktop('observer');
      await until(() => observer!.client.presence?.daemonConnected === true &&
        observer!.client.presence.readOnly === true, 'observer after history seed');
    }
    const started = now();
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
        boot();
      }
      if (scenario === 'drop') {
        await until(() => ids.every(id => count(id, 'dropped') === 1), 'dropped first sends');
        sender.close();
        assert.deepEqual((await outbox.list(identity)).map(item => item.request.id).sort(), [...ids].sort(),
          'the dropped sends survive closing Desktop');
        sender = desktop('sender');
      }
      await until(() => ids.every(id => {
        assert.equal(deliveryErrors.get(id), undefined, `Desktop keeps delivery ${id} for attention`);
        return count(id, 'deltaSaved') === 1;
      }), 'one fake provider delta per lane');
      if (scenario === 'ack') {
        await until(() => ids.every(id => count(id, 'lostAck') > 0), 'post-commit frame loss');
        await until(async () => (await outbox.list(identity)).length === 0, 'accepted status settles the outbox');
        assert.ok(ids.every(id => count(id, 'statusAccepted') > 0));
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
        await stop('SIGKILL');
        assert.ok(ids.every(id => savedRun(id)?.terminal === null), 'the provider was interrupted with no terminal receipt');
        boot();
      } else child!.send({ release: ids });

      await until(() => ids.every(id => savedRun(id)?.terminal), 'durable terminal receipts');
      await until(async () => (await outbox.list(identity)).length === 0, 'outbox clears after acceptance');
      for (let index = 0; index < ids.length; index++) {
        const id = ids[index]!;
        const terminal = JSON.parse(savedRun(id)!.terminal!);
        const interruptedAdmission = interruptsAdmission(scenario) && index === ids.length - 1;
        const retried = scenario === 'drop' || interruptedAdmission;
        assert.equal(count(id, 'attempt'), retried ? 2 : 1);
        if (retried) assert.equal(count(id, 'statusMissing'), 1);
        if (interruptedAdmission) {
          assert.equal(count(id, 'acceptBegin'), 2);
          const deliveryStages = marks.filter(mark => mark.id === id).map(mark => mark.stage);
          assert.ok(deliveryStages.indexOf('beforeCommitPaused') < deliveryStages.indexOf('statusMissing'));
          assert.ok(deliveryStages.indexOf('statusMissing') < deliveryStages.lastIndexOf('attempt'));
        }
        assert.equal(count(id, 'provider'), 1);
        assert.equal(count(id, 'commit'), 1);
        for (const stage of ['relayIngress', 'relayForward']) {
          assert.equal(count(id, stage), route === 'relay' ? (interruptedAdmission ? 2 : 1) : 0);
        }
        assert.equal(JSON.stringify(CodeRequestSchema.parse(JSON.parse(savedRun(id)!.command))), requests.get(id));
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
    const elapsedMs = Math.round(now() - started);
    if (profiling) await stop();
    return report(marks, { route, scenario, lanes, seeded, sessions: seeded ? sessions : null, rounds,
      controlTurnsPendingAtDisconnect, elapsedMs, ...(profiling ? { profiles } : {}) });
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
    console.error(JSON.stringify({ environment, route, scenario, lanes, events, controlTurnsPendingAtDisconnect,
      ...(profiling ? { profiles } : {}),
      diagnostics: diagnostics ?? null, trace }));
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
  assert.ok(['baseline', 'drop', 'precommit', 'precommit-overlap', 'ack', 'crash', 'stale'].includes(scenario));
  assert.ok(['relay', 'direct'].includes(route));
  assert.ok(!interruptsAdmission(scenario) || route === 'relay', 'Pre-commit disconnect requires real relay forwarding');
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
