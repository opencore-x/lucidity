import test from 'node:test';
import assert from 'node:assert/strict';
import { VIDEO_CHUNK_BYTES, type VideoUploadCommand } from '@lucidity/shared';
import { transferVideo } from './videoUpload';
const video = {
  id: '01900000-0000-7000-8000-000000000088',
  computerId: 'computer',
  uri: 'file:///video.mp4',
  name: 'Video.mp4',
  size: VIDEO_CHUNK_BYTES + 13,
  duration: 2,
};

test('upload resumes at the acknowledged offset and only reads one bounded chunk at a time', async () => {
  let offset = 10;
  const reads: number[][] = [],
    commands: VideoUploadCommand[] = [];
  await transferVideo(video, {
    assertActive: () => {},
    progress: () => {},
    read: async (position, length) => {
      reads.push([position, length]);
      return Buffer.alloc(length).toString('base64');
    },
    request: async (command) => {
      commands.push(command);
      if (command.action === 'chunk')
        offset += Buffer.from(command.base64, 'base64').length;
      return { videoId: video.id, offset, ready: command.action === 'finish' };
    },
  });
  assert.deepEqual(reads, [
    [10, VIDEO_CHUNK_BYTES],
    [10 + VIDEO_CHUNK_BYTES, 3],
  ]);
  assert.equal(commands.at(-1)?.action, 'finish');
});

test('cancellation stops sending after the outstanding acknowledgement', async () => {
  let cancelled = false,
    requests = 0;
  await assert.rejects(
    transferVideo(video, {
      assertActive: () => {
        if (cancelled) throw new Error('cancelled');
      },
      progress: () => {},
      read: async () => 'AAAA',
      request: async () => {
        requests++;
        cancelled = true;
        return { videoId: video.id, offset: 0, ready: false };
      },
    }),
    /cancelled/,
  );
  assert.equal(requests, 1);
});

test('a mismatched receipt cannot complete an upload or dispatch a turn', async () => {
  await assert.rejects(
    transferVideo(video, {
      assertActive: () => {},
      progress: () => {},
      read: async () => '',
      request: async () => ({
        videoId: 'different',
        offset: video.size,
        ready: true,
      }),
    }),
    /Invalid/,
  );
});

test('a lost final acknowledgement is recovered without reading or uploading the file again', async () => {
  await transferVideo(video, {
    assertActive: () => {},
    progress: () => {},
    read: async () => {
      throw new Error('must not read');
    },
    request: async (command) => {
      assert.equal(command.action, 'start');
      return { videoId: video.id, offset: video.size, ready: true };
    },
  });
});
