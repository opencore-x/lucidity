import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { type DaemonReleaseManifest } from '@lucidity/shared';
import { UpdateJournal } from './journal.js';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';

const pair = generateKeyPairSync('ed25519');
const keys = { main: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const now = Date.parse('2026-10-28T00:00:00.000Z');
const bootstrap = { version: '0.9.5', stateEpoch: 1, channel: 'stable' as const };
const environment = { managed: true, platform: 'darwin-arm64', nodeVersion: '22.17.0', updateProtocol: 1, rolloutBucket: 0 };
const policy: DaemonReleaseManifest = {
  schema: 1, channel: 'stable', sequence: 7,
  issuedAt: '2026-10-27T00:00:00.000Z', expiresAt: '2026-11-03T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [], rollout: { percent: 100, salt: 'test' },
  release: { version: '0.10.0', stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: ['darwin-arm64'],
    archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz', bytes: 100,
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}` },
};
function signed(value = policy) {
  const payload = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ keyId: 'main', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
}
function fixture(run: (journal: UpdateJournal, directory: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-update-journal-'));
  const journal = new UpdateJournal(directory, bootstrap);
  try { run(journal, directory); }
  finally { journal.close(); rmSync(directory, { recursive: true, force: true }); }
}
function staged(journal: UpdateJournal, minimumVersion = '0.10.0') {
  journal.acceptManifest(signed({ ...policy, minimumVersion }), keys, now);
  journal.recordStaged(policy.release!, environment, now);
}

test('handover ownership is durable, exclusive and removed only by its explicit owner', () => fixture((journal, directory) => {
  const id = 'cd8c87f9-4450-4f5f-9929-d280bc8e2114', other = '89266b87-41a8-46ee-818a-2083b9916711';
  assert.throws(() => journal.claimHandover('invalid'));
  journal.claimHandover(id); journal.claimHandover(id);
  assert.throws(() => journal.claimHandover(other), /owns/);
  assert.throws(() => journal.releaseHandover(other), /owner/);
  journal.acceptManifest(signed(), keys, now);
  journal.close();
  const reopened = new UpdateJournal(directory, bootstrap);
  try {
    assert.deepEqual(reopened.read().handover, { id });
    reopened.releaseHandover(id);
    assert.equal(Object.hasOwn(reopened.read(), 'handover'), false);
    assert.equal(reopened.read().checkpoint?.sequence, 7);
  } finally { reopened.close(); }
}));

test('process exit preserves handover intent and explicit cancellation independently of drain receipts', () => {
  const id = 'cd8c87f9-4450-4f5f-9929-d280bc8e2114';
  for (const phase of ['parked', 'released', 'complete']) fixture((journal, directory) => {
    journal.close();
    const code = `import { UpdateJournal } from ${JSON.stringify(new URL('./journal.ts', import.meta.url).href)};
      const journal = new UpdateJournal(${JSON.stringify(directory)}, ${JSON.stringify(bootstrap)});
      journal.claimHandover(${JSON.stringify(id)});
      ${phase !== 'parked' ? `journal.releaseHandover(${JSON.stringify(id)});` : ''}
      ${phase === 'complete' ? `journal.completeHandoverCancellation(${JSON.stringify(id)});` : ''}
      process.exit(23);`;
    const child = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', code],
      { encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.status, 23, child.stderr);
    const recovered = new UpdateJournal(directory, bootstrap);
    try {
      assert.deepEqual(recovered.read().handover, phase === 'parked' ? { id } : undefined);
      assert.equal(recovered.handoverCancellation(id), phase === 'parked' ? undefined : phase);
      if (phase !== 'parked') assert.throws(() => recovered.claimHandover(id), /cancelled/);
    }
    finally { recovered.close(); }
  });
});

test('handover cancellation receipt and ownership release commit atomically', () => fixture((journal, directory) => {
  const id = 'cd8c87f9-4450-4f5f-9929-d280bc8e2114';
  journal.claimHandover(id);
  const db = new DatabaseSync(join(directory, 'updates.sqlite'));
  try {
    db.exec("CREATE TRIGGER fail_release BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT, 'simulated journal write failure'); END;");
    assert.throws(() => journal.releaseHandover(id), /simulated journal write failure/);
    assert.deepEqual(journal.read().handover, { id });
    assert.equal(journal.handoverCancellation(id), undefined);
    assert.throws(() => journal.completeHandoverCancellation(id), /not released/);
    db.exec('DROP TRIGGER fail_release');
    journal.releaseHandover(id);
    assert.equal(journal.handoverCancellation(id), 'released');
    journal.completeHandoverCancellation(id);
    journal.completeHandoverCancellation(id);
  } finally { db.close(); }
  journal.close();
  const reopened = new UpdateJournal(directory, bootstrap);
  try {
    assert.equal(reopened.handoverCancellation(id), 'complete');
    assert.throws(() => reopened.claimHandover(id), /cancelled/);
  } finally { reopened.close(); }
}));

test('healthy activation retains a previous version and only opens admission after readiness', () => fixture((journal) => {
  staged(journal);
  assert.equal(journal.allowNewWork(), false);
  journal.beginActivation(environment, now);
  assert.equal(journal.allowNewWork(), false);
  assert.throws(() => journal.commitHealthy('0.10.0'));
  journal.selectCandidate();
  assert.equal(journal.allowNewWork(), false);
  assert.throws(() => journal.commitHealthy('0.9.5'));
  journal.commitHealthy('0.10.0');
  assert.equal(journal.allowNewWork(), true);
  assert.equal(journal.read().current.version, '0.10.0');
  assert.deepEqual(journal.read().previous, { version: '0.9.5', stateEpoch: 1 });
  assert.equal(journal.recoveryAction(), 'none');
}));

test('rollback quarantines the candidate and never unblocks an unsupported fallback', () => fixture((journal, directory) => {
  staged(journal, '0.10.0');
  assert.equal(journal.allowNewWork(), false);
  journal.beginActivation(environment, now);
  journal.selectCandidate();
  journal.beginRollback();
  journal.selectPrevious();
  journal.completeRollback('0.9.5');
  assert.equal(journal.allowNewWork(), false);
  assert.equal(journal.decision(environment, now).reason, 'failed_release');
  journal.close();
  const reopened = new UpdateJournal(directory, bootstrap);
  try {
    assert.deepEqual(reopened.read().failedVersions, ['0.10.0']);
    assert.equal(reopened.allowNewWork(), false);
    assert.equal(reopened.decision(environment, now).reason, 'failed_release');
  } finally { reopened.close(); }
}));

test('bad, stale and replayed manifests cannot erase a persisted minimum', () => fixture((journal) => {
  journal.acceptManifest(signed({ ...policy, minimumVersion: '0.10.0' }), keys, now);
  const snapshot = journal.read();
  for (const raw of ['{}', signed(), signed({ ...policy, sequence: 6 })]) {
    assert.throws(() => journal.acceptManifest(raw, keys, now));
    assert.deepEqual(journal.read(), snapshot);
  }
  assert.throws(() => journal.acceptManifest(signed({ ...policy, sequence: 8 }), keys, now + 30 * 86400_000));
  assert.throws(() => journal.decision(environment, now + 30 * 86400_000));
  assert.equal(journal.allowNewWork(), false);
}));

test('a withdrawn, replaced or expired staged candidate cannot activate', () => {
  for (const replacement of [
    { ...policy, sequence: 8, release: null, withdrawnVersions: ['0.10.0'] },
    { ...policy, sequence: 8, release: { ...policy.release!, bytes: 101 } },
    { ...policy, sequence: 8, rollout: { percent: 0, salt: 'test' } },
  ]) fixture((journal) => {
    staged(journal);
    journal.acceptManifest(signed(replacement), keys, now);
    assert.throws(() => journal.beginActivation(environment, now));
    assert.equal(journal.read().current.version, '0.9.5');
    journal.discardStaged();
  });
  fixture((journal) => {
    staged(journal);
    assert.throws(() => journal.beginActivation(environment, now + 30 * 86400_000));
    assert.equal(journal.recoveryAction(), 'discard_staged');
  });
});

test('preparation cannot claim a different artifact and transaction order is enforced', () => fixture((journal) => {
  journal.acceptManifest(signed({ ...policy, minimumVersion: '0.10.0' }), keys, now);
  assert.throws(() => journal.recordStaged({ ...policy.release!, bytes: 99 }, environment, now), /Prepared release/);
  assert.throws(() => journal.selectCandidate());
  assert.throws(() => journal.selectPrevious());
  journal.recordStaged(policy.release!, environment, now);
  assert.throws(() => journal.recordStaged(policy.release!, environment, now));
  journal.beginActivation(environment, now);
  assert.throws(() => journal.discardStaged());
  journal.beginRollback();
  journal.recoveryFailed();
  assert.equal(journal.allowNewWork(), false);
  assert.equal(journal.recoveryAction(), 'manual_recovery');
  assert.throws(() => journal.beginRollback());
}));

test('one updater owns an installation; a different channel cannot silently adopt it', () => fixture((journal, directory) => {
  assert.throws(() => new UpdateJournal(directory, bootstrap), /already running/);
  journal.close();
  assert.throws(() => new UpdateJournal(directory, { ...bootstrap, channel: 'beta' }), /channel/);
  const reopened = new UpdateJournal(directory, { ...bootstrap, version: '9.0.0' });
  assert.equal(reopened.read().current.version, '0.9.5');
  reopened.close();
}));

test('abrupt process exit preserves each activation boundary and releases ownership', () => {
  const cases = [
    ['', 'discard_staged'],
    ['journal.beginActivation(environment, now);', 'rollback'],
    ['journal.beginActivation(environment, now); journal.selectCandidate();', 'rollback'],
    ['journal.beginActivation(environment, now); journal.selectCandidate(); journal.beginRollback();', 'rollback'],
    ['journal.beginActivation(environment, now); journal.selectCandidate(); journal.beginRollback(); journal.selectPrevious();', 'rollback'],
    ['journal.beginActivation(environment, now); journal.selectCandidate(); journal.commitHealthy("0.10.0");', 'none'],
  ] as const;
  for (const [steps, action] of cases) {
    const directory = mkdtempSync(join(tmpdir(), 'lucidity-update-crash-'));
    try {
      const initial = new UpdateJournal(directory, bootstrap);
      staged(initial);
      initial.close();
      const code = `import { UpdateJournal } from ${JSON.stringify(new URL('./journal.ts', import.meta.url).href)};
        const journal = new UpdateJournal(${JSON.stringify(directory)}, ${JSON.stringify(bootstrap)});
        const environment = ${JSON.stringify(environment)}; const now = ${now};
        ${steps}
        process.exit(23);`;
      const child = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10_000 });
      assert.equal(child.status, 23, child.stderr);
      const recovered = new UpdateJournal(directory, bootstrap);
      try {
        assert.equal(recovered.recoveryAction(), action);
        assert.equal(recovered.read().checkpoint?.sequence, 7);
        if (action === 'rollback') {
          assert.equal(recovered.allowNewWork(), false);
          recovered.beginRollback();
          recovered.selectPrevious();
          recovered.completeRollback('0.9.5');
          assert.equal(recovered.allowNewWork(), false);
          assert.deepEqual(recovered.read().failedVersions, ['0.10.0']);
        }
      } finally { recovered.close(); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});

test('legacy metadata without client requirements cannot authorize routine upgrades', () => fixture((journal) => {
  journal.acceptManifest(signed(), keys, now);
  assert.equal(journal.decision(environment, now).reason, 'no_client_requirement');
  assert.throws(() => journal.recordStaged(policy.release!, environment, now), /not eligible/);
}));

test('legacy policy changes during startup cannot mark an unsupported candidate healthy', () => {
  for (const replacement of [
    { ...policy, sequence: 8, release: null, withdrawnVersions: ['0.10.0'] },
    { ...policy, sequence: 8, release: null, minimumVersion: '0.11.0' },
  ]) fixture((journal) => {
    staged(journal);
    journal.beginActivation(environment, now);
    journal.selectCandidate();
    journal.acceptManifest(signed(replacement), keys, now);
    assert.throws(() => journal.commitHealthy('0.10.0'), /release policy/);
    assert.equal(journal.recoveryAction(), 'rollback');
    assert.equal(journal.allowNewWork(), false);
    journal.beginRollback();
    journal.selectPrevious();
    journal.completeRollback('0.9.5');
    assert.equal(journal.allowNewWork(), replacement.minimumVersion === '0.9.5');
  });
});
