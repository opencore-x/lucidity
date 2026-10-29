import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, truncate } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ARTIFACT_MAX_BYTES, artifactFromToolResult, ArtifactSchema } from '@lucidity/shared';
import { saveArtifact } from './artifacts.js';

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-artifacts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, 'notes'), checkout = join(root, 'checkout');
  await mkdir(vault); await mkdir(checkout);
  return { root, vault, checkout, sourceRoots: [checkout] };
}

test('saved outputs survive checkout removal, preserve bytes and have stable content identities', async (t) => {
  const f = await fixture(t);
  const source = join(f.checkout, 'Screen.png');
  const bytes = Buffer.from('synthetic image output');
  await writeFile(source, bytes);
  const first = await saveArtifact(f.vault, source, { ...f, project: 'Lucidity', caption: 'Project screen' });
  const second = await saveArtifact(f.vault, source, { ...f, project: 'Lucidity' });
  assert.equal(first.id, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(first.id, second.id);
  assert.notEqual(first.path, second.path);
  assert.equal(first.mediaType, 'image/png');
  assert.equal(first.caption, 'Project screen');
  assert.match(first.path, /^Artifacts\/Lucidity\//);
  assert.deepEqual(await readFile(source), bytes);
  await rm(f.checkout, { recursive: true });
  assert.deepEqual(await readFile(join(f.vault, first.path)), bytes);
  assert.deepEqual(artifactFromToolResult([{ type: 'text', text: JSON.stringify({ type: 'lucidity.artifact', artifact: first }) }]), first);
});

test('outside sources, source links, destination links and oversized files are rejected', async (t) => {
  const f = await fixture(t);
  const outside = join(f.root, 'private.txt');
  await writeFile(outside, 'private');
  await assert.rejects(saveArtifact(f.vault, outside, f), /checkout/);
  await symlink(outside, join(f.checkout, 'linked.txt'));
  await assert.rejects(saveArtifact(f.vault, join(f.checkout, 'linked.txt'), f), /checkout/);
  const source = join(f.checkout, 'report.pdf');
  await writeFile(source, '%PDF-1.4');
  await symlink(f.checkout, join(f.vault, 'Artifacts'));
  await assert.rejects(saveArtifact(f.vault, source, f), /real directory/);
  await rm(join(f.vault, 'Artifacts'));
  await truncate(source, ARTIFACT_MAX_BYTES + 1);
  await assert.rejects(saveArtifact(f.vault, source, f), /100 MB/);
  assert.equal(await readFile(outside, 'utf8'), 'private');
});

test('daily folders group concurrent attachments without replacing existing files or user edits', async (t) => {
  const f = await fixture(t);
  const source = join(f.checkout, 'Screen.png');
  await writeFile(source, 'original');
  const first = await saveArtifact(f.vault, source, f);
  assert.match(first.path, /^Artifacts\/Coding\/\d{4}-\d{2}-\d{2}\/Screen\.png$/);
  await writeFile(join(f.vault, first.path), 'user edit');
  const copies = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
    const folder = join(f.checkout, String(index));
    await mkdir(folder);
    const source = join(folder, 'Screen.png');
    const content = `screenshot ${index}`;
    await writeFile(source, content);
    return { artifact: await saveArtifact(f.vault, source, f), content };
  }));
  assert.equal(new Set([first.path, ...copies.map(({ artifact }) => artifact.path)]).size, 9);
  for (const { artifact, content } of copies) {
    assert.equal(dirname(artifact.path), dirname(first.path));
    assert.equal(artifact.name, 'Screen.png');
    assert.ok(artifact.path.endsWith('.png'));
    assert.equal(await readFile(join(f.vault, artifact.path), 'utf8'), content);
    assert.equal(artifact.id, createHash('sha256').update(content).digest('hex'));
  }
  assert.equal(await readFile(join(f.vault, first.path), 'utf8'), 'user edit');
  assert.deepEqual(await readdir(join(f.vault, 'Artifacts', 'Coding')), [dirname(first.path).split('/').at(-1)]);
});

test('receipts reject traversal and never interpret arbitrary tool prose as an artifact', () => {
  const artifact = { id: 'a'.repeat(64), path: '../secret', name: 'file', size: 1, mediaType: 'text/plain' };
  assert.equal(ArtifactSchema.safeParse(artifact).success, false);
  assert.equal(artifactFromToolResult([{ type: 'text', text: JSON.stringify({ type: 'lucidity.artifact', artifact }) }]), undefined);
  assert.equal(artifactFromToolResult([{ type: 'text', text: 'Saved /tmp/file.png' }]), undefined);
});

test('long and Unicode filenames preserve the extension used by native viewers', async (t) => {
  const f = await fixture(t);
  for (const name of ['Review '.repeat(25) + '.pdf', '報'.repeat(70) + '.pdf', 'a'.repeat(119) + '🧪.pdf', 'Report\u007f.pdf']) {
    const source = join(f.checkout, name);
    await writeFile(source, '%PDF-1.4');
    const artifact = await saveArtifact(f.vault, source, f);
    assert.ok(artifact.name.endsWith('.pdf'));
    assert.ok(Buffer.byteLength(artifact.name) < 255);
    assert.doesNotThrow(() => encodeURIComponent(artifact.name));
    if (name.includes('🧪')) assert.ok(artifact.name.endsWith('🧪.pdf'));
    assert.equal(artifact.mediaType, 'application/pdf');
    assert.equal(await readFile(join(f.vault, artifact.path), 'utf8'), '%PDF-1.4');
  }
});

test('video outputs retain their media types for native playback', async (t) => {
  const f = await fixture(t);
  for (const [extension, mediaType] of [['mp4', 'video/mp4'], ['mov', 'video/quicktime'], ['m4v', 'video/x-m4v']]) {
    const source = join(f.checkout, `Clip.${extension}`);
    await writeFile(source, 'synthetic video bytes');
    const artifact = await saveArtifact(f.vault, source, f);
    assert.equal(artifact.mediaType, mediaType);
    assert.equal(await readFile(join(f.vault, artifact.path), 'utf8'), 'synthetic video bytes');
  }
});
