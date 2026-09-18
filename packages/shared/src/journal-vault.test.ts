import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  JournalVault,
  JournalVaultError,
  type JournalFiles,
} from './journal-vault.js';
import { LocalSearchIndex } from './vault-search.js';
import {
  migrateJournal,
  type JournalMigrationApi,
  type JournalStorageStatus,
} from './journal-migration.js';

const owner = '0199628e-e4d0-7000-8000-000000000001';
let next = 10;
const uuid = () =>
  `0199628e-e4d0-7000-8000-${String(next++).padStart(12, '0')}`;
function fixture(copy = new Map<string, string>()) {
  const db = new DatabaseSync(':memory:');
  const index = new LocalSearchIndex({
    exec: async (s) => {
      db.exec(s);
    },
    run: async (s, args = []) => {
      db.prepare(s).run(...args);
    },
    all: async <T>(s: string, args: (string | number | null)[] = []) =>
      db.prepare(s).all(...args) as T[],
  });
  let scope = 'apple-one',
    fail = false,
    writes = 0,
    uploaded = true;
  const files: JournalFiles = {
    scope: async () => scope,
    list: async () =>
      [...copy].map(([path, content]) => ({
        path,
        fingerprint: content,
        uploaded,
      })),
    read: async (path) => {
      const content = copy.get(path);
      if (content === undefined) throw Error('missing');
      return content;
    },
    create: async (path, content) => {
      if (fail) throw Error('disk full');
      if (copy.has(path)) throw Error('exists');
      copy.set(path, content);
      writes++;
    },
    remove: async (path, expected) => {
      if (copy.get(path) !== expected) throw Error('changed');
      copy.delete(path);
    },
    hash: async (text) => createHash('sha256').update(text).digest('hex'),
    uuid,
  };
  return {
    vault: new JournalVault(owner, files, async () => index),
    files,
    copy,
    index,
    db,
    changeAccount: () => {
      scope = 'apple-two';
    },
    setUploaded: (value: boolean) => {
      uploaded = value;
    },
    failWrites: () => {
      fail = true;
    },
    writes: () => writes,
  };
}
const input = (id = uuid()) => ({
  id,
  localDate: '2026-09-18',
  timeZone: 'Asia/Tokyo',
  capturedAt: new Date('2026-09-17T23:30:00Z'),
  transcript: 'First words. Visit Higashiyama.',
  source: 'typed' as const,
  durationMs: 42000,
});

test('durable raw record, exact retry, correction/revert and disposable index rebuild', async () => {
  const f = fixture(),
    capture = input();
  const saved = await f.vault.capture(capture);
  assert.equal(saved.transcript, capture.transcript);
  await f.vault.capture(capture);
  assert.equal(f.writes(), 1);
  assert.equal((await f.vault.days())[0]?.localDate, '2026-09-18');
  assert.equal((await f.vault.search('Higashiyama')).length, 1);
  const corrected = await f.vault.correct(
    saved.id,
    'Visit Gion instead.',
    saved.revisions,
  );
  assert.equal(corrected.transcript, capture.transcript);
  assert.equal((await f.vault.search('Higashiyama')).length, 0);
  assert.equal((await f.vault.search('Gion'))[0]?.id, saved.id);
  await f.index.clear();
  const rebuilt = new JournalVault(owner, f.files, async () => f.index);
  assert.equal(
    (await rebuilt.day(capture.localDate))?.segments[0]?.correctedTranscript,
    'Visit Gion instead.',
  );
  assert.equal((await rebuilt.search('Gion')).length, 1);
  await rebuilt.correct(saved.id, null, corrected.revisions);
  assert.equal((await rebuilt.search('Higashiyama')).length, 1);
});

test('concurrent offline corrections retain both words and require an explicit resolution', async () => {
  const first = fixture();
  const saved = await first.vault.capture(input());
  const second = fixture(new Map(first.copy));
  await first.vault.correct(saved.id, 'Device one correction', saved.revisions);
  await second.vault.correct(
    saved.id,
    'Device two correction',
    saved.revisions,
  );
  for (const [path, body] of second.copy) first.copy.set(path, body);
  const conflicted = (await first.vault.day(saved.localDate))!.segments[0]!;
  assert.equal(conflicted.conflicts.length, 2);
  assert.deepEqual(
    new Set(conflicted.conflicts.map((c) => c.text)),
    new Set(['Device one correction', 'Device two correction']),
  );
  assert.equal((await first.vault.search('correction')).length, 0);
  await assert.rejects(
    first.vault.correct(saved.id, 'stale edit', saved.revisions),
    (e) => e instanceof JournalVaultError && e.code === 'changed',
  );
  await first.vault.correct(
    saved.id,
    'Both changes combined',
    conflicted.revisions,
  );
  assert.equal((await first.vault.search('combined')).length, 1);
});

test('deletion removes bodies, clears search and dominates a stale offline replay', async () => {
  const f = fixture(),
    saved = await f.vault.capture(input());
  await f.vault.correct(saved.id, 'Corrected private words', saved.revisions);
  const stale = new Map(f.copy);
  await f.vault.delete(saved.id);
  assert.equal(f.copy.size, 1);
  assert.ok(![...f.copy.values()].join().includes('private words'));
  for (const [path, content] of stale) f.copy.set(path, content);
  assert.equal((await f.vault.days()).length, 0);
  assert.equal(f.copy.size, 1);
  assert.equal((await f.vault.search('Higashiyama')).length, 0);
  await assert.rejects(
    f.vault.capture(input(saved.id)),
    (e) => e instanceof JournalVaultError && e.code === 'deleted',
  );
});

test('disk failure never acknowledges a capture and account switches invalidate cached text', async () => {
  const f = fixture();
  f.failWrites();
  await assert.rejects(f.vault.capture(input()), /disk full/);
  assert.equal(f.vault.segments().length, 0);
  const good = fixture();
  await good.vault.capture(input());
  good.changeAccount();
  await assert.rejects(
    good.vault.search('Higashiyama'),
    (e) => e instanceof JournalVaultError && e.code === 'changed',
  );
  assert.equal(good.vault.segments().length, 0);
  assert.equal(
    (
      await good.index.search(
        `apple-one:journal:${owner}`,
        'journal',
        'Higashiyama',
      )
    ).length,
    0,
  );
});

test('external raw edits are preserved for repair and cannot silently replace indexed evidence', async () => {
  const f = fixture();
  await f.vault.capture(input());
  const [path, content] = [...f.copy][0]!;
  f.copy.set(path, content.replace('First words.', 'External change.'));
  await assert.rejects(
    f.vault.refresh(),
    (e) => e instanceof JournalVaultError && e.code === 'invalid',
  );
  assert.ok(f.copy.get(path)?.includes('External change.'));
  assert.equal(
    (
      await f.index.search(
        `apple-one:journal:${owner}`,
        'journal',
        'Higashiyama',
      )
    ).length,
    0,
  );
});

async function withSuggestion(kind: 'task' | 'link' = 'task') {
  const f = fixture();
  const segment = await f.vault.capture(input());
  const now = new Date();
  const observation = {
    id: uuid(),
    userId: owner,
    segmentId: segment.id,
    kind: 'commitment' as const,
    label: 'Private evidence sentinel',
    value: null,
    unit: null,
    occurredAt: null,
    confidence: 0.8,
    startOffset: 0,
    endOffset: 11,
    projectId: null,
    taskId: null,
    personUserId: null,
    createdAt: now,
    updatedAt: now,
  };
  const proposal = {
    id: uuid(),
    userId: owner,
    kind,
    summary: 'Private suggestion sentinel',
    confidence: 0.8,
    observationId: observation.id,
    payload:
      kind === 'task'
        ? { title: 'Chosen public task title' }
        : {
            target: 'project' as const,
            targetId: uuid(),
            targetName: 'Chosen project',
          },
    source: 'extractor-test',
    status: 'pending' as const,
    resultId: null,
    rejectionReason: null,
    decidedAt: null,
    createdAt: now,
    updatedAt: now,
    evidence: {
      segmentId: segment.id,
      localDate: segment.localDate,
      capturedAt: segment.capturedAt,
      quote: segment.transcript.slice(0, 11),
    },
  };
  await f.vault.writeExtraction({
    segmentId: segment.id,
    revision: segment.revisions[0]!,
    extractorVersion: 'test',
    observations: [observation],
    proposals: [proposal],
  });
  return { ...f, segment, observation, proposal };
}
test('a changed correction invalidates evidence, pending suggestions and stale extraction results', async () => {
  const f = await withSuggestion();
  assert.equal((await f.vault.proposals()).length, 1);
  assert.equal((await f.vault.unextracted('test')).length, 0);
  await f.vault.correct(
    f.segment.id,
    'Different private words',
    f.segment.revisions,
  );
  assert.equal((await f.vault.proposals()).length, 0);
  assert.equal((await f.vault.unextracted('test')).length, 1);
  await assert.rejects(
    f.vault.writeExtraction({
      segmentId: f.segment.id,
      revision: f.segment.revisions[0]!,
      extractorVersion: 'next',
      observations: [f.observation],
      proposals: [f.proposal],
    }),
    (e) => e instanceof JournalVaultError && e.code === 'changed',
  );
});
test('lost task response retries the durable action without publishing evidence or losing the decision', async () => {
  const f = await withSuggestion();
  const published = new Map<string, unknown>();
  let calls = 0;
  const publish = async (id: string, task: unknown) => {
    calls++;
    published.set(id, task);
    if (calls === 1) throw Error('response lost');
    return { id };
  };
  const noLinks = async () => {
    throw Error('no link publication');
  };
  await assert.rejects(
    f.vault.decide({ id: f.proposal.id, decision: 'accept' }, publish, noLinks),
    /response lost/,
  );
  await assert.rejects(
    f.vault.decide({ id: f.proposal.id, decision: 'reject' }, publish, noLinks),
    /may already have been added/,
  );
  await f.vault.decide(
    { id: f.proposal.id, decision: 'accept' },
    publish,
    noLinks,
  );
  assert.equal(published.size, 1);
  assert.deepEqual(
    [...published.values()],
    [{ title: 'Chosen public task title' }],
  );
  const rebuilt = new JournalVault(owner, f.files, async () => f.index);
  assert.equal((await rebuilt.proposals()).length, 0);
  assert.equal((await rebuilt.proposals('all'))[0]!.resultId, f.proposal.id);
  await rebuilt.delete(f.segment.id);
  assert.ok(![...f.copy.values()].join().includes('Private evidence sentinel'));
  assert.ok(
    ![...f.copy.values()].join().includes('Private suggestion sentinel'),
  );
});
test('accepted local links rebuild onto observations without publishing Journal text', async () => {
  const f = await withSuggestion('link');
  const target = (f.proposal.payload as { targetId: string }).targetId;
  await f.vault.decide(
    { id: f.proposal.id, decision: 'accept' },
    async () => {
      throw Error('No task should be published');
    },
    async (kind, id) => {
      assert.equal(kind, 'project');
      assert.equal(id, target);
    },
  );
  const rebuilt = new JournalVault(owner, f.files, async () => f.index);
  assert.equal(
    (await rebuilt.day(f.segment.localDate))!.segments[0]!.observations[0]!
      .projectId,
    target,
  );
});
test('out-of-order cloud corrections report incomplete history until their parent arrives', async () => {
  const f = fixture();
  const initial = await f.vault.capture(input());
  const first = await f.vault.correct(
    initial.id,
    'First correction',
    initial.revisions,
  );
  await f.vault.correct(initial.id, 'Second correction', first.revisions);
  const parent = [...f.copy].find(
    ([path, body]) =>
      path.includes('/corrections/') && body.endsWith('First correction'),
  )!;
  f.copy.delete(parent[0]);
  assert.equal((await f.vault.search('Second')).length, 0);
  assert.ok(f.vault.getSnapshot().pending > 0);
  f.copy.set(...parent);
  assert.equal((await f.vault.search('Second')).length, 1);
  assert.equal(f.vault.getSnapshot().pending, 0);
});
test('migration verification requires uploaded originals or uploaded deletion markers before server removal', async () => {
  const source = fixture(),
    saved = await source.vault.capture(input());
  const day = (await source.vault.day(saved.localDate))!;
  const f = fixture();
  const receipt = await f.vault.importLegacy({
    days: [day],
    segments: [saved],
    observations: [],
    extractions: [],
    proposals: [],
  });
  await f.vault.activate(
    uuid(),
    'a'.repeat(64),
    receipt.vaultDigest,
    receipt.files,
  );
  f.setUploaded(false);
  await assert.rejects(f.vault.verifyMigration(true), /Wait until iCloud/);
  f.setUploaded(true);
  assert.equal((await f.vault.verifyMigration(true)).files, 2);
  await f.vault.delete(saved.id);
  assert.equal((await f.vault.verifyMigration(true)).files, 2);
});

test('migration resumes partial files, preserves corrected history and suggestions, and recovers a lost cutover response', async () => {
  const source = await withSuggestion();
  const day = (await source.vault.day(source.segment.localDate))!;
  const segment = {
    ...source.segment,
    correctedTranscript: 'First words. Corrected imported history.',
  };
  const snapshot = JSON.parse(
    JSON.stringify({
      days: [day],
      segments: [segment],
      observations: [source.observation],
      extractions: [
        {
          segmentId: segment.id,
          extractorVersion: 'test',
          extractedAt: new Date('2027-01-01T00:00:00Z'),
          model: 'legacy-model',
        },
      ],
      proposals: [source.proposal],
    }),
  );
  const original = JSON.stringify(snapshot);
  const hash = source.files.hash;
  const digest = await hash(
    Object.entries(snapshot)
      .map(
        ([entity, rows]) =>
          entity +
          '\n' +
          (rows as unknown[]).map((row) => JSON.stringify(row) + '\n').join(''),
      )
      .join(''),
  );
  let status: JournalStorageStatus = {
      userId: owner,
      mode: 'migrating',
      migrationId: uuid(),
      vaultReceipt: null,
    },
    completes = 0;
  const api: JournalMigrationApi = {
    begin: async () => status,
    page: async (entity) => ({ items: snapshot[entity], next: null }),
    manifest: async () => ({
      migrationId: status.migrationId!,
      digest,
      counts: Object.fromEntries(
        Object.entries(snapshot).map(([key, value]) => [
          key,
          (value as unknown[]).length,
        ]),
      ),
    }),
    complete: async (receipt) => {
      completes++;
      status = {
        ...status,
        mode: 'private',
        vaultReceipt: receipt.vaultDigest,
      };
      throw Error('lost cutover response');
    },
  };
  const target = fixture();
  const create = target.files.create;
  target.files.create = async (path, content) => {
    if (target.writes() >= 2) throw Error('disk interrupted');
    await create(path, content);
  };
  await assert.rejects(
    migrateJournal(api, target.vault, hash),
    /disk interrupted/,
  );
  assert.equal(completes, 0);
  assert.equal(target.vault.activation(), undefined);
  target.files.create = create;
  await assert.rejects(
    migrateJournal(api, target.vault, hash, undefined, async () => {
      throw Error('phone outbox unavailable');
    }),
    /phone outbox/,
  );
  assert.equal(completes, 0);
  assert.equal(target.vault.activation(), undefined);
  await assert.rejects(migrateJournal(api, target.vault, hash), /lost cutover/);
  const after = target.writes();
  assert.equal((await migrateJournal(api, target.vault, hash)).mode, 'private');
  assert.equal(
    target.writes(),
    after,
    'Completed retry never reimports old hosted rows',
  );
  const restored = (await target.vault.day(day.localDate))!.segments[0]!;
  assert.equal(restored.id, source.segment.id);
  assert.equal(restored.transcript, source.segment.transcript);
  assert.equal(restored.correctedTranscript, segment.correctedTranscript);
  assert.equal(restored.timeZone, 'Asia/Tokyo');
  assert.equal(
    restored.capturedAt.toISOString(),
    source.segment.capturedAt.toISOString(),
  );
  assert.equal(restored.observations[0]!.id, source.observation.id);
  assert.equal((await target.vault.proposals())[0]!.id, source.proposal.id);
  assert.equal(
    JSON.stringify(snapshot),
    original,
    'Source history remains unchanged',
  );
});

test('empty and failed extraction results remain local and are not repeatedly sent to AI', async () => {
  const f = fixture();
  const segment = await f.vault.capture(input());
  await f.vault.writeExtraction({
    segmentId: segment.id,
    revision: segment.revisions[0]!,
    extractorVersion: 'empty',
    observations: [],
    proposals: [],
  });
  assert.equal((await f.vault.unextracted('empty')).length, 0);
  await f.vault.writeExtraction({
    segmentId: segment.id,
    revision: segment.revisions[0]!,
    extractorVersion: 'error',
    error: 'extraction_failed',
    observations: [],
    proposals: [],
  });
  assert.equal((await f.vault.unextracted('error')).length, 0);
  assert.equal((await f.vault.unextracted('next')).length, 1);
});
