// Synthetic native acceptance only. The fixture owns both leases in one process;
// its PID is known independently of Scheduler state. This is not production
// process discovery or a real provider/queue readiness implementation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DaemonLease } from '../dist/daemonLease.js';
import { UpdateJournal } from '../dist/updates/journal.js';
import { createHandoverShutdown } from '../dist/updates/handoverShutdown.js';
import { createUpdateServiceLifetime } from '../dist/updates/serviceLifetime.js';
import { publishHandoverControl, readHandoverControl } from '../dist/updates/handoverDiscovery.js';
import { openReplacementHelper } from '../dist/updates/replacementHelper.js';
import { controlledReplacement } from '../dist/updates/replacementControl.js';
import { stoppedOwnership } from '../dist/updates/stoppedOwnership.js';
import { windowsBootstrapMigration } from '../dist/updates/windowsBootstrapReplacement.js';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const save = (path, value) => writeFile(path, JSON.stringify(value), { mode: 0o600 });
async function waitFor(check, description) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error(`Timed out waiting for ${description}`);
}

export async function fixtureSupervisor(configPath) {
  const config = await json(configPath);
  const journal = new UpdateJournal(join(config.directory, 'journal'), { ...config.release, channel: config.channel });
  const daemon = new DaemonLease(join(config.directory, 'daemon'));
  const observed = { pid: process.pid, node: process.version, release: config.release.version,
    npm: execFileSync(process.execPath, [config.npmCli, '--version'], { encoding: 'utf8', windowsHide: true }).trim() };
  await save(join(config.directory, 'observed.json'), observed);
  const lifetime = createUpdateServiceLifetime({
    publishControl: () => publishHandoverControl(join(config.directory, 'handover-control'), shutdown),
    stopPolling() {}, stopConnection() {}, async stopService() { daemon.close(); }, closeJournal() { journal.close(); },
  });
  // The transport polls pending work. Match the service's idempotent promise,
  // including the asynchronous marker write, instead of releasing twice.
  let cancellation;
  const shutdown = createHandoverShutdown({
    async prepareHandover(id) {
      if (cancellation?.id === id) throw Error('Fixture handover already cancelled');
      journal.claimHandover(id);
    },
    cancelHandover(id) {
      if (cancellation?.id === id) return cancellation.result;
      const result = Promise.resolve().then(async () => {
        journal.releaseHandover(id);
        await save(join(config.directory, 'resumed.json'), { ...observed, id, handover: journal.read().handover ?? null });
      });
      cancellation = { id, result };
      return result;
    },
  }, lifetime.stop, () => { process.exitCode = 1; });
  try { await lifetime.enableHandoverControl(); }
  catch (error) { await lifetime.stop(); throw error; }
}

export async function runBootstrapHelper(f, options, request, action) {
  const plan = await json(join(f.home, 'replacement-plan.json'));
  const directory = join(f.home, 'handover-control');
  const intent = { id: f.intent, installation: f.home, requestHash: plan.requestHash };
  const withStoppedOwnership = await stoppedOwnership({ directory: f.home, daemonDirectory: options.daemonDirectory,
    async assertProcessesExited() {
      let observed;
      try { observed = await json(join(f.home, 'observed.json')); }
      catch (error) { if (error.code === 'ENOENT' && action === 'helper-begin') return; throw error; }
      assert.ok(Number.isSafeInteger(observed.pid) && observed.pid > 0 && observed.pid !== process.pid);
      try { process.kill(observed.pid, 0); }
      catch (error) { if (error.code === 'ESRCH') return; throw error; }
      throw Error('Fixture supervisor has not exited');
    },
  });
  const native = await windowsBootstrapMigration({ sid: f.sid, name: f.task, systemRoot: process.env.SystemRoot,
    withStoppedOwnership, migration: { request, receiptPath: plan.receiptPath, requestHash: plan.requestHash, service: options },
  });
  const control = controlledReplacement(directory, native);
  let helper, retainedForRestart = false, completed = false;
  async function ready(version) {
    await waitFor(async () => {
      try {
        const observed = await json(join(f.home, 'observed.json'));
        if (observed.release !== (version === 'previous' ? f.old : f.next).release.version) return false;
        await readHandoverControl(directory); return true;
      } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }, `${version} fixture control publication`);
  }
  try {
    helper = await openReplacementHelper(directory, intent);
    if (action === 'helper-begin') {
      await native.start('previous'); await ready('previous');
      await assert.rejects(helper.run({ ...control.forward, async replace() {
        await control.forward.replace(); throw Error('simulated lost migration reply');
      } }), /simulated lost migration reply/);
      assert.equal(helper.read().phase, 'replacing');
      assert.equal(await native.inspect(), 'absent'); await native.assertStopped();
      retainedForRestart = true;
      console.log(JSON.stringify({ phase: 'replacing', detached: true, restartRequired: true }));
      return;
    }
    assert.equal(helper.read().phase, 'replacing');
    const forward = { ...control.forward,
      async start() { await control.forward.start(); await ready('candidate'); },
      async verify(id) {
        await control.forward.verify(id);
        if (f.helperRollback) throw Error('simulated candidate rejection');
      },
    };
    if (f.helperRollback) {
      await assert.rejects(helper.run(forward), /simulated candidate rejection/);
      await helper.rollback({ ...control.rollback, async startPrevious() {
        await control.rollback.startPrevious(); await ready('previous');
      } });
    } else await helper.run(forward);
    completed = true;
    const expected = f.helperRollback ? 'previous' : 'candidate';
    assert.equal(helper.read().phase, f.helperRollback ? 'rolled_back' : 'complete');
    assert.equal(await native.inspect(), expected);
    const resumed = await json(join(f.home, 'resumed.json'));
    const versions = expected === 'previous' ? f.oldVersions : f.newVersions;
    assert.deepEqual(resumed, { pid: resumed.pid, ...versions, release: (expected === 'previous' ? f.old : f.next).release.version,
      id: intent.id, handover: null });
    console.log(JSON.stringify({ phase: helper.read().phase, authenticated: true, resumed: expected, ...versions }));
  } finally {
    try {
      if (!retainedForRestart) {
        // Graceful authenticated shutdown only. On uncertainty leave diagnostics
        // and the uniquely named job for explicit recovery, never force-kill it.
        await control.rollback.detach(completed ? randomUUID() : intent.id);
        assert.equal(await native.inspect(), 'absent'); await native.assertStopped();
      }
    } finally { await helper?.close(); }
  }
}
