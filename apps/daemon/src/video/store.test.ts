import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { VideoStore } from './store.js';
import { VideoUploadCommandSchema, CodeRequestSchema } from '@lucidity/shared';

test('a crash during upload creation does not block later uploads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lucid-video-'));
  try {
    const videoId = randomUUID();
    const dir = join(root, videoId);
    await mkdir(dir);
    await writeFile(join(dir, 'upload.part'), '');
    await writeFile(join(dir, 'manifest.tmp'), '{');
    const store = new VideoStore(root);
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
    const store = new VideoStore(join(root, 'uploads'));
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
    const restarted = new VideoStore(join(root, 'uploads'));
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
    const store = new VideoStore(root),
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
      store = new VideoStore(root);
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
    assert.equal((await new VideoStore(root).command(start)).ready, true);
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
