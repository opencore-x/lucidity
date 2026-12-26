import assert from 'node:assert/strict';
import { join } from 'node:path';
import { configView, type DaemonConfig } from '../../apps/daemon/src/config.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { startRoomClient } from '../../apps/daemon/src/room/client.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { daemonProfiler } from './profile.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import type { DaemonMilestone } from './daemonLifecycle.js';

const [root, apiUrl] = process.argv.slice(2);
assert.ok(process.send && root && apiUrl && process.env.HOME === root);
assert.match(apiUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
const milestone = (stage: DaemonMilestone) => {
  if (process.env.LUCIDITY_FIXTURE_LIFECYCLE === '1')
    process.send!({ milestone: stage, childMs: performance.now() });
};
milestone('entry');

const repo = { id: 'fixture-repo', path: join(root, 'repo') };
const config: DaemonConfig = {
  apiKey: 'luc_reliability_fixture', apiUrl, machineName: 'Fixture', briefingTime: '08:00',
  chatModel: 'sonnet', chatEffort: 'low', codeModel: 'sonnet', codeEffort: 'low',
  delivery: 'stdout', vaultPath: root, shellCwd: root, reflect: false, chatPort: 0,
  weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
  repos: [repo], repoRoots: [], allowInPlace: false, agentMode: 'off',
  capabilities: { tasks: false, memory: false, connected: false, automations: false },
};
const fail = (): never => { throw new Error('Unexpected non-Code provider call'); };
const profiler = process.env.LUCIDITY_FIXTURE_PROFILE === '1' ? daemonProfiler() : undefined;
const logOptions = { dir: join(root, 'turns') };
const logs = profiler ? profiler.wrap('openRuntime', () => new TurnLogStore(logOptions))() : new TurnLogStore(logOptions);
const workspaces = new WorkspaceRegistry(logs.runtime, () => config.repos, join(root, 'workers'));
milestone('storage-open');
if (profiler) {
  logs.runtime.latestSession = profiler.wrap('latestSession', logs.runtime.latestSession);
  logs.runtime.accept = profiler.wrap('sqliteAccept', logs.runtime.accept);
  logs.runtime.append = profiler.wrap('sqliteAppend', logs.runtime.append);
  logs.runtime.read = profiler.wrap('sqliteRead', logs.runtime.read);
  logs.append = profiler.wrap('logAppend', logs.append);
  workspaces.list = profiler.wrap('workspaceList', workspaces.list);
  workspaces.continuationFields = profiler.wrap('continuationFields', workspaces.continuationFields);
  DurableTurnQueue.prototype.enqueue = profiler.wrap('queueEnqueue', DurableTurnQueue.prototype.enqueue);
}
const mark = (id: string, stage: string) => process.send!({
  id, stage, process: `daemon:${process.pid}`, originMs: performance.timeOrigin,
  ms: performance.timeOrigin + performance.now(),
});
let pauseBeforeCommitWorkerId: string | undefined;
const accept = logs.runtime.accept.bind(logs.runtime);
logs.runtime.accept = (...args) => {
  const [request] = args;
  mark(request.id, 'acceptBegin');
  if (pauseBeforeCommitWorkerId && request.kind === 'code' && request.workerId === pauseBeforeCommitWorkerId) {
    mark(request.id, 'beforeCommitPaused');
    // accept() is synchronous. Hold its caller here until the fixture kills this process.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000);
    return assert.fail('The fixture did not interrupt the daemon before admission');
  }
  const result = accept(...args);
  if (!result.duplicate) mark(args[0].id, 'commit');
  return result;
};
const releases = new Map<string, () => void>();
const admission = process.env.LUCIDITY_FIXTURE_LOCAL === '1' ? new WorkAdmission() : undefined;
admission?.resume();
const start = () => startRoomClient({
  config, computerId: 'fixture-computer', getConfig: () => configView(config),
  admission,
  turnLogs: logs, workspaces, capturesDir: join(root, 'captures'), incidentsDir: join(root, 'incidents'),
  logger: () => {},
  harness: { ask: fail, askStream: fail, briefing: fail, briefingStream: fail, attentionBoard: fail, journal: fail },
  vault: { path: root, readPersona: () => '', readMemoryFacts: () => [], writeMemoryFacts: fail, writeSessionLog: fail },
  providerHealth: () => ({ claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } }),
  async codeHandler(request, { send }) {
    mark(request.id, 'provider');
    const sessionId = process.env.LUCIDITY_MOBILE_REGRESSION === '1' ? `fixture-session-${request.workerId}` : undefined;
    if (sessionId && request.resume === sessionId) mark(request.id, 'fixtureResumed');
    const released = new Promise<void>(resolve => releases.set(request.id, resolve));
    send({ type: 'delta', requestId: request.id, text: 'Fixture reply' });
    mark(request.id, 'deltaSaved');
    await released;
    releases.delete(request.id);
    send({ type: 'done', requestId: request.id, text: 'Fixture reply', ...(sessionId ? { sessionId } : {}) });
  },
});
const daemon = profiler ? profiler.wrap('startRoomClient', start)() : start();
milestone('room-started');
process.on('message', async (message: {
  release?: string[]; shutdown?: boolean; pauseBeforeCommitWorkerId?: string; admission?: 'pause' | 'resume';
}) => {
  if (admission && message.admission) {
    if (message.admission === 'pause') await admission.pause();
    else admission.resume();
    process.send!({ admission: message.admission });
  }
  if (message.pauseBeforeCommitWorkerId) {
    pauseBeforeCommitWorkerId = message.pauseBeforeCommitWorkerId;
    process.send!({ armedWorkerId: pauseBeforeCommitWorkerId });
  }
  for (const id of message.release ?? []) releases.get(id)?.();
  if (!message.shutdown) return;
  for (const release of releases.values()) release();
  daemon.stop();
  await daemon.drain();
  logs.runtime.close();
  if (profiler) process.send!({ profile: profiler.finish() }, () => process.exit(0));
  else process.exit(0);
});
