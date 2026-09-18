import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNodeJournalVault } from './journal.js';
import { listNotes, readNote, writeNote, searchNotes } from './vault.js';
const owner = '0199628e-e4d0-7000-8000-000000000001';
let counter = 0;
const uuid = () =>
  `0199628e-e4d0-7000-8000-${String(++counter).padStart(12, '0')}`;
test('real folder writes rebuild privately; generic Notes cannot enumerate, search or overwrite Journal records', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-journal-files-'));
  const root = join(directory, 'vault'),
    cache = join(directory, 'cache');
  await mkdir(root);
  try {
    const vault = await openNodeJournalVault(root, owner, {
      uuid,
      cacheRoot: cache,
    });
    const saved = await vault.capture({
      id: uuid(),
      localDate: '2026-09-18',
      capturedAt: new Date('2026-09-18T10:00:00Z'),
      transcript: 'Synthetic private journal filesystem sentinel',
      source: 'typed',
    });
    const files = await readdir(
      join(root, 'Journal', 'Records', owner, 'captures', '2026', '09', '18'),
    );
    assert.equal(files.length, 1);
    assert.ok((await readdir(cache)).some((name) => name.endsWith('.sqlite')));
    assert.deepEqual(listNotes(root), []);
    assert.deepEqual(searchNotes(root, 'filesystem sentinel'), []);
    const path = `Journal/Records/${owner}/captures/2026/09/18/${saved.id}.md`;
    assert.throws(() => readNote(root, path), /Use Journal/);
    assert.throws(
      () =>
        writeNote(
          root,
          `./Journal/Records/${owner}/captures/2026/09/18/${saved.id}.md`,
          'overwrite',
          'overwrite',
        ),
      /Use Journal/,
    );
    const reopened = await openNodeJournalVault(root, owner, {
      uuid,
      cacheRoot: cache,
    });
    assert.equal((await reopened.search('filesystem sentinel')).length, 1);
    await reopened.delete(saved.id);
    assert.equal((await vault.days()).length, 0);
    assert.equal((await vault.search('filesystem sentinel')).length, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test('Journal refuses linked directories instead of writing outside the selected vault', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-journal-links-'));
  const root = join(directory, 'vault'),
    outside = join(directory, 'outside');
  await mkdir(root);
  await mkdir(outside);
  try {
    await symlink(outside, join(root, 'Journal'));
    const vault = await openNodeJournalVault(root, owner, {
      uuid,
      cacheRoot: join(directory, 'cache'),
    });
    await assert.rejects(vault.days(), /linked directories/);
    await assert.rejects(
      vault.capture({
        id: uuid(),
        localDate: '2026-09-18',
        capturedAt: new Date(),
        transcript: 'Must never be written outside',
        source: 'typed',
      }),
      /linked directories/,
    );
    assert.deepEqual(await readdir(outside), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a thousand-capture history rebuilds from canonical files into a new local index', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-journal-history-'));
  const root = join(directory, 'vault');
  await mkdir(root);
  try {
    const vault = await openNodeJournalVault(root, owner, {
      uuid,
      cacheRoot: join(directory, 'cache'),
    });
    const at = new Date('2026-09-18T10:00:00Z');
    const day = {
      id: uuid(),
      userId: owner,
      localDate: '2026-09-18',
      timeZone: 'Asia/Tokyo',
      createdAt: at,
      updatedAt: at,
    };
    const segments = Array.from({ length: 1000 }, (_, i) => ({
      id: uuid(),
      userId: owner,
      dayId: day.id,
      capturedAt: new Date(at.getTime() + i * 1000),
      transcript: `Synthetic history entry ${i}. ${'A quiet morning walk through the city. '.repeat(8)}`,
      correctedTranscript: null,
      durationMs: 1000,
      source: 'typed',
      engine: null,
      createdAt: at,
      updatedAt: at,
    }));
    await vault.importLegacy({
      days: [day],
      segments,
      observations: [],
      extractions: [],
      proposals: [],
    });
    const rebuilt = await openNodeJournalVault(root, owner, {
      uuid,
      cacheRoot: join(directory, 'rebuilt-cache'),
    });
    const start = performance.now();
    assert.equal((await rebuilt.days())[0]!.segmentCount, 1000);
    const cold = performance.now() - start,
      warmStart = performance.now();
    const results = await rebuilt.search('history entry 999');
    assert.equal(results.length, 1);
    assert.equal(results[0]!.id, segments[999]!.id);
    t.diagnostic(
      `Synthetic local filesystem: 1,000 captures, cold rebuild ${Math.round(cold)}ms, warm search including file reconciliation ${Math.round(performance.now() - warmStart)}ms. iCloud download time is excluded.`,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
