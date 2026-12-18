import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, utimes, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { VideoStore, videoToolsAvailable } from './store.js';
import { AttachmentStore } from '../attachments/store.js';
import { attachmentInUse } from '../attachments/cleanup.js';
import { RuntimeStore } from '../runtimeStore.js';
import { uuidv7 } from 'uuidv7';
import { VideoUploadCommandSchema, CodeRequestSchema } from '@lucidity/shared';

test('video startup probes run concurrently and both tools must succeed', async () => {
  const pending = new Map<string, () => void>();
  const available = videoToolsAvailable(binary => new Promise<void>(resolve => pending.set(binary, resolve)));
  assert.deepEqual([...pending.keys()], ['ffmpeg', 'ffprobe']);
  for (const resolve of pending.values()) resolve();
  assert.equal(await available, true);
  for (const missing of ['ffmpeg', 'ffprobe']) {
    assert.equal(await videoToolsAvailable(async binary => {
      if (binary === missing) throw new Error('Unavailable');
    }), false);
  }
});

const DAY = 86400_000;
async function cachedVideo(root: string, created: number, ready = true) {
  const id = randomUUID(), dir = join(root, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ name: 'clip.mp4', size: 3, created, ready }));
  await writeFile(join(dir, ready ? 'video.mp4' : 'upload.part'), 'abc');
  await utimes(join(dir, 'manifest.json'), new Date(created), new Date(created));
  return id;
}

test('periodic video cleanup expires staging and frames, preserving the retained chat copy', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-cleanup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let clock = Date.now();
  const videos = new VideoStore(join(root, 'videos'), { available: true, now: () => clock });
  const attachments = new AttachmentStore(join(root, 'attachments'), { now: () => clock, previews: false });
  const completed = await cachedVideo(videos.root, clock);
  const partial = await cachedVideo(videos.root, clock, false);
  const frames = join(videos.root, completed, 'frames-example');
  await mkdir(frames); await writeFile(join(frames, 'frame.jpg'), 'scratch');
  await attachments.adopt({ id: completed, path: join(videos.root, completed, 'video.mp4'), name: 'clip.mp4' });
  await attachments.bind([completed], uuidv7());
  clock += DAY + 1;
  assert.deepEqual(await videos.sweep(), { abandoned: 1, caches: 0 });
  await assert.rejects(stat(join(videos.root, partial)), { code: 'ENOENT' });
  clock += 6 * DAY;
  assert.deepEqual(await videos.sweep(), { abandoned: 0, caches: 1 });
  await assert.rejects(stat(frames), { code: 'ENOENT' });
  assert.deepEqual(await attachments.sweep(), { abandoned: 0, caches: 0 });
  assert.equal(await readFile(join(attachments.root, completed, 'content.mp4'), 'utf8'), 'abc');
  assert.equal((await attachments.references([completed]))[0]!.id, completed);
});

test('video cleanup uses persisted activity for resumed uploads and recently read clips', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-activity-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let clock = Date.now();
  const options = { available: true, now: () => clock };
  const store = new VideoStore(root, options);
  const partial = await cachedVideo(root, clock, false);
  const completed = await cachedVideo(root, clock);
  clock += 8 * DAY;
  const reading = store.resolve(completed);
  const resume = store.command({ action: 'start', videoId: partial, name: 'clip.mp4', size: 3 });
  const sweeping = store.sweep();
  await reading;
  assert.equal((await resume).offset, 3);
  assert.deepEqual(await sweeping, { abandoned: 0, caches: 0 });
  const restarted = new VideoStore(root, options);
  clock += 23 * 60 * 60_000;
  assert.deepEqual(await restarted.sweep(), { abandoned: 0, caches: 0 });
  clock += 2 * 60 * 60_000;
  assert.deepEqual(await restarted.sweep(), { abandoned: 1, caches: 0 });
  clock += 6 * DAY;
  assert.deepEqual(await restarted.sweep(), { abandoned: 0, caches: 1 });
});

test('queued and active requests protect video caches until every referencing turn finishes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-active-'));
  let clock = Date.now();
  const runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(async () => { runtime.close(); await rm(root, { recursive: true, force: true }); });
  const store = new VideoStore(join(root, 'videos'), { available: true, now: () => clock, inUse: id => attachmentInUse(runtime, id) });
  const videoId = await cachedVideo(store.root, clock);
  const attachment = { id: videoId, name: 'clip.mp4', size: 3, mediaType: 'video/mp4', sha256: 'a'.repeat(64), origin: 'upload' };
  const requests = [uuidv7(), uuidv7()];
  for (const id of requests) {
    runtime.accept({ id, senderKind: 'human', kind: 'code', repoId: 'repo', workerId: uuidv7(), stream: true, prompt: 'watch' });
    runtime.append(id, { type: 'queue_state', state: 'queued', at: clock });
    runtime.set('request-attachments', id, [attachment]);
  }
  runtime.append(requests[1]!, { type: 'queue_state', state: 'running', at: clock });
  clock += 8 * DAY;
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 0 });
  runtime.append(requests[1]!, { type: 'done', text: 'done' });
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 0 }, 'the queued request still needs the cache');
  runtime.append(requests[0]!, { type: 'done', text: 'done' });
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 1 });
});

test('cleanup leaves malformed records and symlinks alone, and expires only idle creation remnants', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-unknown-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let clock = Date.now();
  const store = new VideoStore(join(root, 'videos'), { available: true, now: () => clock });
  const malformed = await cachedVideo(store.root, clock);
  await writeFile(join(store.root, malformed, 'manifest.json'), '{}');
  const fresh = join(store.root, randomUUID());
  await mkdir(fresh); await writeFile(join(fresh, 'upload.part'), '');
  const published = join(store.root, randomUUID());
  await mkdir(published); await writeFile(join(published, 'video.mp4'), 'preserve');
  const outside = join(root, 'outside');
  await mkdir(outside); await writeFile(join(outside, 'upload.part'), 'preserve');
  await symlink(outside, join(store.root, randomUUID()));
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 0 });
  clock += 8 * DAY;
  assert.deepEqual(await store.sweep(), { abandoned: 1, caches: 0 });
  assert.equal(await readFile(join(store.root, malformed, 'video.mp4'), 'utf8'), 'abc');
  assert.equal(await readFile(join(published, 'video.mp4'), 'utf8'), 'preserve');
  assert.equal(await readFile(join(outside, 'upload.part'), 'utf8'), 'preserve');
});

test('a crash during upload creation does not block later uploads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-'));
  try {
    const videoId = randomUUID();
    const dir = join(root, videoId);
    await mkdir(dir);
    await writeFile(join(dir, 'upload.part'), '');
    await writeFile(join(dir, 'manifest.tmp'), '{');
    const store = new VideoStore(root, { available: true });
    assert.equal(
      (
        await store.command({
          action: 'start',
          videoId,
          name: 'clip.mp4',
          size: 10,
        })
      ).offset,
      0,
    );
    assert.equal(
      (
        await store.command({
          action: 'start',
          videoId: randomUUID(),
          name: 'next.mp4',
          size: 10,
        })
      ).offset,
      0,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('video upload resumes after restart, accepts identical retries, validates media and resolves only completed clips', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-'));
  try {
    const input = join(root, 'fixture.mp4');
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=128x72:r=24:d=1',
      '-c:v',
      'libx264',
      input,
    ]);
    const bytes = await readFile(input),
      videoId = randomUUID();
    const store = new VideoStore(join(root, 'uploads'), { available: true });
    const start = {
      action: 'start' as const,
      videoId,
      name: 'Recording.mp4',
      size: bytes.length,
    };
    assert.equal((await store.command(start)).offset, 0);
    await assert.rejects(store.resolve(videoId), /Finish uploading/);
    const chunk = {
      action: 'chunk' as const,
      videoId,
      offset: 0,
      base64: bytes.subarray(0, 100).toString('base64'),
    };
    assert.equal((await store.command(chunk)).offset, 100);
    assert.equal((await store.command(chunk)).offset, 100);
    await assert.rejects(
      store.command({ ...chunk, base64: Buffer.alloc(100).toString('base64') }),
      /differs/,
    );
    await assert.rejects(store.command({ ...chunk, offset: 101 }), /position/);
    await assert.rejects(
      store.command({ action: 'finish', videoId }),
      /incomplete/,
    );
    const restarted = new VideoStore(join(root, 'uploads'), { available: true });
    assert.equal((await restarted.command(start)).offset, 100);
    await restarted.command({
      ...chunk,
      offset: 100,
      base64: bytes.subarray(100).toString('base64'),
    });
    assert.equal(
      (await restarted.command({ action: 'finish', videoId })).ready,
      true,
    );
    assert.equal((await restarted.command(start)).ready, true);
    assert.deepEqual(
      await readFile((await restarted.resolve(videoId)).path),
      bytes,
    );
    await restarted.command({ action: 'cancel', videoId });
    await assert.rejects(restarted.resolve(videoId), /no longer/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('untrusted metadata and oversized chunks cannot select filesystem paths', () => {
  assert.equal(
    VideoUploadCommandSchema.safeParse({
      action: 'cancel',
      videoId: '../escape',
    }).success,
    false,
  );
  assert.equal(
    VideoUploadCommandSchema.safeParse({
      action: 'start',
      videoId: randomUUID(),
      name: '../clip',
      size: 4,
    }).success,
    false,
  );
  assert.equal(
    VideoUploadCommandSchema.safeParse({
      action: 'chunk',
      videoId: randomUUID(),
      offset: 0,
      base64: 'A'.repeat(300_000),
    }).success,
    false,
  );
  assert.equal(
    CodeRequestSchema.safeParse({
      id: '019c3705-bee7-7d39-aed8-18bfd0344ae1',
      kind: 'code',
      repoId: 'test',
      prompt: 'Inspect',
      videos: ['../../secret'],
    }).success,
    false,
  );
});

test('a file with a video extension is not sufficient for completion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-'));
  try {
    const store = new VideoStore(root, { available: true }),
      videoId = randomUUID();
    await store.command({ action: 'start', videoId, name: 'bad.mp4', size: 3 });
    await store.command({
      action: 'chunk',
      videoId,
      offset: 0,
      base64: 'YWJj',
    });
    await assert.rejects(store.command({ action: 'finish', videoId }));
    await assert.rejects(store.resolve(videoId), /Finish uploading/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('completed publication recovers after a crash before manifest update and context includes actual sampled frames', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { videoContext } = await import('./context.js');
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-'));
  try {
    const videoId = randomUUID(),
      store = new VideoStore(root, { available: true });
    const input = join(root, 'input.mp4');
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=72x128:r=24:d=1',
      '-c:v',
      'libx264',
      input,
    ]);
    const bytes = await readFile(input);
    const start = {
      action: 'start' as const,
      videoId,
      name: 'portrait.mp4',
      size: bytes.length,
    };
    await store.command(start);
    await store.command({
      action: 'chunk',
      videoId,
      offset: 0,
      base64: bytes.toString('base64'),
    });
    await store.command({ action: 'finish', videoId });
    const manifest = join(root, videoId, 'manifest.json');
    await writeFile(
      manifest,
      JSON.stringify({
        ...JSON.parse(await readFile(manifest, 'utf8')),
        ready: false,
      }),
    );
    assert.equal((await new VideoStore(root, { available: true }).command(start)).ready, true);
    const text = await videoContext(store, [videoId]);
    assert.match(text, /no audio track/);
    const frames = text.split('\n').filter((line) => /^\d+\.\d+s: /.test(line));
    assert.equal(frames.length, 6);
    for (const line of frames)
      assert.ok((await readFile(line.split('s: ')[1]!)).length > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
