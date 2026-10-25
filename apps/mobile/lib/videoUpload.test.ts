import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CodeRequestSchema,
  VIDEO_CHUNK_BYTES,
  type VideoUploadCommand,
} from '@lucidity/shared';
import { transferVideo, transferVideos } from './videoUpload';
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

const clips = Array.from({ length: 4 }, (_, index) => ({
  ...video,
  id: `01900000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`,
  uri: `file:///clip-${index}.mp4`,
  size: 3,
}));

test('three clips upload in order and retry skips completed clips after a later failure', async () => {
  const offsets = new Map<string, number>();
  const ready = new Set<string>();
  const reads: string[] = [];
  const validated: string[] = [];
  const progress: number[] = [];
  let fail = true;
  const io = {
    assertActive: () => {},
    validate: async (clip: typeof video) => {
      validated.push(clip.id);
    },
    read: async (clip: typeof video) => {
      reads.push(clip.id);
      return 'YWJj';
    },
    progress: (index: number, total: number) => {
      assert.equal(total, 3);
      progress.push(index);
    },
    request: async (command: VideoUploadCommand) => {
      assert.equal(validated.length, 3);
      if (command.action === 'chunk') offsets.set(command.videoId, 3);
      if (command.action === 'finish') {
        if (command.videoId === clips[1]!.id && fail) {
          fail = false;
          throw new Error('disconnected');
        }
        ready.add(command.videoId);
      }
      return {
        videoId: command.videoId,
        offset: offsets.get(command.videoId) ?? 0,
        ready: ready.has(command.videoId),
      };
    },
  };
  await assert.rejects(transferVideos(clips.slice(0, 3), io), /disconnected/);
  assert.deepEqual([...ready], [clips[0]!.id]);
  validated.length = 0;
  await transferVideos(clips.slice(0, 3), io);
  assert.deepEqual(
    [...ready],
    clips.slice(0, 3).map((clip) => clip.id),
  );
  assert.deepEqual(
    reads,
    clips.slice(0, 3).map((clip) => clip.id),
  );
  assert.ok(progress.includes(2));
});

test('cancelling a multi-clip upload prevents remaining clips from starting', async () => {
  let cancelled = false;
  const started: string[] = [];
  await assert.rejects(
    transferVideos(clips.slice(0, 3), {
      assertActive: () => {
        if (cancelled) throw new Error('cancelled');
      },
      validate: async () => {},
      read: async () => {
        throw new Error('already uploaded');
      },
      progress: () => {},
      request: async (command) => {
        started.push(command.videoId);
        cancelled = true;
        return { videoId: command.videoId, offset: 3, ready: true };
      },
    }),
    /cancelled/,
  );
  assert.deepEqual(started, [clips[0]!.id]);
});

test('the code schema and uploader accept at most three clips', async () => {
  const request = {
    id: video.id,
    kind: 'code',
    repoId: 'repo',
    prompt: 'Inspect these clips',
    videos: clips.slice(0, 3).map((clip) => clip.id),
  };
  assert.equal(CodeRequestSchema.safeParse(request).success, true);
  assert.equal(
    CodeRequestSchema.safeParse({
      ...request,
      videos: clips.map((clip) => clip.id),
    }).success,
    false,
  );
  await assert.rejects(
    transferVideos(clips, {
      assertActive: () => {},
      validate: async () => {
        assert.fail('must reject before validation');
      },
      read: async () => '',
      progress: () => {},
      request: async () => {
        throw new Error('must not send');
      },
    }),
    /up to 3 videos/,
  );
});
