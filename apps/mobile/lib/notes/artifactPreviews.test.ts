import assert from 'node:assert/strict';
import test from 'node:test';
import type { Artifact } from '@lucidity/shared';
import type { ArtifactPreview } from '../../modules/icloud-vault/src/ICloudVault.types';
import { createArtifactPreviews } from './artifactPreviews';

const file: Artifact = { id: 'a'.repeat(64), path: 'Files/a.png', name: 'a.png', size: 100, mediaType: 'image/png' };
const preview: ArtifactPreview = { uri: 'file:///copy', thumbnailUri: 'file:///thumb', path: file.path };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture() {
  let changed: (reason: 'files' | 'account') => void = () => {};
  let calls = 0, unsubscribed = 0;
  const releases: string[] = [];
  const backend = {
    prepareArtifact: async () => { calls++; return preview; },
    releaseArtifact: async (uri: string) => { releases.push(uri); },
    subscribe: (listener: typeof changed) => { changed = listener; return () => { unsubscribed++; }; },
  };
  const cache = createArtifactPreviews(backend, 'Not available on this device.');
  return { cache, backend, releases, change: (reason: 'files' | 'account') => changed(reason),
    calls: () => calls, unsubscribed: () => unsubscribed };
}

test('equivalent receipts, concurrent rows and scroll remounts reuse a ready preview', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const first = f.cache.watch(file, () => {});
  const second = f.cache.watch({ ...file }, () => {});
  await tick();
  assert.equal(f.calls(), 1);
  first(); second();
  t.mock.timers.tick(10_000);
  assert.equal(f.cache.get({ ...file }).preview, preview);
  const remounted = f.cache.watch({ ...file, caption: 'Updated caption' }, () => {});
  f.cache.retry(file); f.change('files');
  t.mock.timers.tick(400);
  await tick();
  assert.equal(f.calls(), 1);
  assert.deepEqual(f.releases, []);
  remounted();
  t.mock.timers.tick(60_000);
  assert.deepEqual(f.releases, [preview.uri]);
  assert.equal(f.unsubscribed(), 1);
});

test('file notifications and foreground retries do not overlap a slow lookup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  let finish!: (value: ArtifactPreview) => void;
  let calls = 0;
  f.backend.prepareArtifact = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const stop = f.cache.watch(file, () => {});
  f.change('files'); f.cache.retry(file);
  t.mock.timers.tick(400);
  assert.equal(calls, 1);
  finish(preview); await tick();
  assert.equal(f.cache.get(file).preview, preview);
  stop(); t.mock.timers.tick(60_000);
});

test('a failed lookup stays settled across remounts and can retry after sync', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  let calls = 0;
  f.backend.prepareArtifact = async () => { calls++; throw new Error('Waiting for iCloud'); };
  const stop = f.cache.watch(file, () => {}); await tick(); stop();
  const remount = f.cache.watch({ ...file }, () => {}); await tick();
  assert.equal(calls, 1);
  assert.equal(f.cache.get(file).error, 'Waiting for iCloud');
  f.backend.prepareArtifact = async () => preview;
  f.change('files'); t.mock.timers.tick(400); await tick();
  assert.equal(f.cache.get(file).preview, preview);
  remount(); t.mock.timers.tick(60_000);
});

test('account changes discard ready and offscreen copies and reject late old-account results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const stop = f.cache.watch(file, () => {}); await tick();
  f.change('account');
  assert.equal(f.cache.get(file).preview, undefined);
  assert.deepEqual(f.releases, [preview.uri]);
  let finish!: (value: ArtifactPreview) => void;
  f.backend.prepareArtifact = () => new Promise(resolve => { finish = resolve; });
  t.mock.timers.tick(400);
  f.change('account');
  finish({ ...preview, uri: 'file:///late' }); await tick();
  assert.equal(f.cache.get(file).preview, undefined);
  assert.ok(f.releases.includes('file:///late'));
  stop(); f.change('account');
  assert.equal(f.unsubscribed(), 1);
});

test('expiration discards an in-flight result and a changed file identity performs a new lookup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  let finish!: (value: ArtifactPreview) => void;
  f.backend.prepareArtifact = () => new Promise(resolve => { finish = resolve; });
  const stop = f.cache.watch(file, () => {}); stop();
  t.mock.timers.tick(60_000);
  finish(preview); await tick();
  assert.deepEqual(f.releases, [preview.uri]);
  f.backend.prepareArtifact = async () => preview;
  const changed = { ...file, id: 'b'.repeat(64) };
  const stopChanged = f.cache.watch(changed, () => {}); await tick();
  assert.equal(f.cache.get(file).preview, undefined);
  assert.equal(f.cache.get(changed).preview, preview);
  stopChanged(); t.mock.timers.tick(60_000);
});

test('offscreen cache is bounded by file bytes and entry count, never evicting a visible preview', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const stopVisible = f.cache.watch(file, () => {}); await tick();
  for (let i = 0; i < 10; i++) {
    const stop = f.cache.watch({ ...file, path: `Files/${i}.png`, size: 60 * 1024 * 1024 }, () => {});
    await tick(); stop();
  }
  assert.equal(f.releases.length, 9);
  assert.equal(f.cache.get(file).preview, preview);
  stopVisible(); t.mock.timers.tick(60_000);
  assert.equal(f.releases.length, 11);
});

test('small offscreen previews are limited to eight, and manual retry settles a failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  for (let i = 0; i < 10; i++) {
    const stop = f.cache.watch({ ...file, path: `Files/${i}.png` }, () => {});
    await tick(); stop();
  }
  assert.equal(f.releases.length, 2);
  t.mock.timers.tick(60_000);
  assert.equal(f.releases.length, 10);
  f.backend.prepareArtifact = async () => { throw new Error('Not downloaded'); };
  const stop = f.cache.watch(file, () => {}); await tick();
  f.backend.prepareArtifact = async () => preview;
  f.cache.retry({ ...file }); await tick();
  assert.deepEqual(f.cache.get(file), { preview, loading: false });
  stop(); t.mock.timers.tick(60_000);
});
