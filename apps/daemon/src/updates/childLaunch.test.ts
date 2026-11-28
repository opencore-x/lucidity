import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { UpdateJournal } from './journal.js';

const bootstrap = { version: '0.10.0', stateEpoch: 1, channel: 'stable' as const };
function fixture(run: (journal: UpdateJournal, directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-child-launch-'));
  const journal = new UpdateJournal(directory, bootstrap);
  try { run(journal, directory); }
  finally { journal.close(); rmSync(directory, { recursive: true, force: true }); }
}

test('a reservation survives abrupt exit before PID publication and blocks recovery', () => fixture((journal, directory) => {
  journal.close();
  const id = randomUUID();
  const code = `import { UpdateJournal } from ${JSON.stringify(new URL('./journal.ts', import.meta.url).href)};
    const journal = new UpdateJournal(${JSON.stringify(directory)}, ${JSON.stringify(bootstrap)});
    journal.reserveChildLaunch(${JSON.stringify(id)});
    process.exit(23);`;
  const child = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', code],
    { encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 23, child.stderr);
  const recovered = new UpdateJournal(directory, bootstrap);
  try {
    assert.throws(() => recovered.assertChildExited(), /outcome is unknown/);
    assert.throws(() => recovered.reserveChildLaunch(randomUUID()));
    assert.throws(() => recovered.completeChildLaunch(randomUUID()), /does not match/);
    assert.throws(() => recovered.assertChildExited(), /outcome is unknown/);
  } finally { recovered.close(); }
}));

test('a recorded live PID remains blocking after journal reopen', () => fixture((journal, directory) => {
  const id = randomUUID();
  journal.reserveChildLaunch(id);
  journal.recordChildProcess(id, process.pid);
  journal.close();
  const recovered = new UpdateJournal(directory, bootstrap);
  try {
    assert.throws(() => recovered.assertChildExited(), /still exists/);
    assert.throws(() => recovered.recordChildProcess(id, process.pid + 1), /does not match/);
    assert.throws(() => recovered.recordChildProcess(randomUUID(), process.pid), /does not match/);
    assert.throws(() => recovered.assertChildExited(), /still exists/);
  } finally { recovered.close(); }
}));

test('permission and unexpected probe errors preserve the receipt; only ESRCH clears it', t => fixture(journal => {
  const id = randomUUID();
  journal.reserveChildLaunch(id);
  journal.recordChildProcess(id, process.pid);
  const probe = t.mock.method(process, 'kill', () => { throw Object.assign(Error('denied'), { code: 'EPERM' }); });
  assert.throws(() => journal.assertChildExited(), /denied/);
  probe.mock.mockImplementation(() => { throw Error('unknown probe failure'); });
  assert.throws(() => journal.assertChildExited(), /unknown probe failure/);
  probe.mock.mockImplementation(() => true as const);
  assert.throws(() => journal.assertChildExited(), /still exists/);
  probe.mock.mockImplementation(() => { throw Object.assign(Error('gone'), { code: 'ESRCH' }); });
  journal.assertChildExited();
  journal.assertChildExited();
  assert.throws(() => journal.completeChildLaunch(id), /does not match/);
}));

test('observed exit retires only its own reservation and allows the next launch', () => fixture(journal => {
  const first = randomUUID(), second = randomUUID();
  journal.reserveChildLaunch(first);
  assert.throws(() => journal.recordChildProcess(first, 0));
  assert.throws(() => journal.recordChildProcess(first, -1));
  assert.throws(() => journal.recordChildProcess(first, 1.2));
  journal.completeChildLaunch(first);
  journal.reserveChildLaunch(second);
  assert.throws(() => journal.completeChildLaunch(first), /does not match/);
  assert.throws(() => journal.assertChildExited(), /outcome is unknown/);
  journal.completeChildLaunch(second);
  journal.assertChildExited();
}));
