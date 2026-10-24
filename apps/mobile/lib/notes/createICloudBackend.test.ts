import assert from 'node:assert/strict';
import test from 'node:test';
import { createICloudBackend, type NativeVault } from './createICloudBackend';

function fixture() {
  let content = '# Trip\nOriginal';
  let revision = 'account:1';
  let beforeWrite: (() => void) | undefined;
  const calls: unknown[][] = [];
  const entry = {
    path: 'Trips/Japan.md',
    modifiedAt: 1,
    downloaded: true,
    uploaded: false,
    hasConflicts: false,
  };
  const native: NativeVault = {
    async listDocuments() {
      return [entry];
    },
    async importDocuments() {
      return [];
    },
    async presentDocument() {},
    async list() {
      return [entry];
    },
    async read() {
      return { ...entry, content, revision };
    },
    async write(path, next, mode, expected) {
      calls.push([path, next, mode, expected]);
      beforeWrite?.();
      if (mode === 'overwrite' && expected !== revision) throw new Error('changed');
      content = next;
      revision = 'account:2';
      return { ...entry, revision };
    },
    addListener() {
      return { remove() {} };
    },
  };
  return {
    native,
    calls,
    get content() {
      return content;
    },
    race() {
      beforeWrite = () => {
        content = 'External edit';
        revision = 'account:external';
      };
    },
  };
}

test('edit carries the version read to the coordinated write', async () => {
  const f = fixture();
  await createICloudBackend(f.native).edit('Trips/Japan.md', 'Original', 'Updated');
  assert.deepEqual(f.calls, [['Trips/Japan.md', '# Trip\nUpdated', 'overwrite', 'account:1']]);
});

test('an external edit between read and write is preserved', async () => {
  const f = fixture();
  f.race();
  await assert.rejects(
    createICloudBackend(f.native).edit('Trips/Japan.md', 'Original', 'Stale'),
    /changed/
  );
  assert.equal(f.content, 'External edit');
});

test('missing native module fails explicitly without a local fallback', async () => {
  const backend = createICloudBackend(null);
  await assert.rejects(backend.list(), /native Lucidity build/);
  await assert.rejects(backend.write('Trip.md', 'Draft'), /native Lucidity build/);
});

test('chat attachments require the native verifier, including on older installed builds', async () => {
  const f = fixture();
  const artifact = { id: 'a'.repeat(64), path: 'Artifacts/screen.png', name: 'screen.png', size: 20, mediaType: 'image/png' };
  const backend = createICloudBackend(f.native);
  await assert.rejects(backend.prepareArtifact!(artifact), /latest native Lucidity build/);
  await assert.rejects(backend.presentArtifact!(artifact, 'export'), /latest native Lucidity build/);
  f.native.prepareArtifact = async (path, id, size) => {
    assert.deepEqual([path, id, size], [artifact.path, artifact.id, artifact.size]);
    return { path: 'Moved/screen.png', uri: 'file:///cache/screen.png' };
  };
  f.native.presentArtifact = async () => { throw new Error('account changed'); };
  assert.equal((await backend.prepareArtifact!(artifact)).path, 'Moved/screen.png');
  await assert.rejects(backend.presentArtifact!(artifact, 'preview'), /account changed/);
  f.native.prepareArtifact = async () => {
    throw new Error('ICloudVaultException: Let iCloud finish syncing. (at ICloudVault/ICloudVaultModule.swift:8)');
  };
  await assert.rejects(backend.prepareArtifact!(artifact), { message: 'Let iCloud finish syncing.' });
});

test('read retains frontmatter, full content and revision for safe editing', async () => {
  const f = fixture();
  const note = await createICloudBackend(f.native).read('Trips/Japan.md');
  assert.equal(note.title, 'Trip');
  assert.equal(note.revision, 'account:1');
  assert.equal(note.content, '# Trip\nOriginal');
});

test('empty or ambiguous replacements cannot mutate a note', async () => {
  const f = fixture();
  const backend = createICloudBackend(f.native);
  await assert.rejects(backend.edit('Trips/Japan.md', '', 'x'), /empty/);
  await assert.rejects(backend.edit('Trips/Japan.md', 'i', 'x'), /more than once/);
  assert.deepEqual(f.calls, []);
});

test('AI edits preserve replacement text literally, including dollar patterns', async () => {
  const f = fixture();
  const replacement = "$& $$ $` $'";
  await createICloudBackend(f.native).edit('Trips/Japan.md', 'Original', replacement);
  assert.equal(f.content, '# Trip\n' + replacement);
});

test('delete carries the confirmed revision and preserves native failures', async () => {
  const f = fixture();
  let removed = false;
  f.native.remove = async (path, expected) => {
    assert.equal(path, 'Trips/Japan.md');
    if (expected !== 'account:1') throw new Error('changed');
    removed = true;
    return true;
  };
  const backend = createICloudBackend(f.native);
  await assert.rejects(backend.remove('Trips/Japan.md', 'account:old'), /changed/);
  assert.equal(removed, false);
  await backend.remove('Trips/Japan.md', 'account:1');
  assert.equal(removed, true);
});

test('delete on older native clients reports the required build instead of falling back', async () => {
  const f = fixture();
  await assert.rejects(
    createICloudBackend(f.native).remove('Trips/Japan.md', 'account:1'),
    /latest native/
  );
  assert.equal(f.content, '# Trip\nOriginal');
});
