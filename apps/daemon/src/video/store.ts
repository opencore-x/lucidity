import {
  mkdir,
  readFile,
  writeFile,
  readdir,
  stat,
  open,
  rename,
  rm,
  lstat,
  utimes,
} from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  VideoUploadCommandSchema,
  VideoIdSchema,
  VIDEO_MAX_SECONDS,
  VIDEO_MAX_BYTES,
  type VideoUploadCommand,
  type VideoUploadReceipt,
} from '@lucidity/shared';

const exec = promisify(execFile);
const ManifestSchema = z.object({
  name: z.string(),
  size: z.number().int().positive().max(VIDEO_MAX_BYTES),
  created: z.number().finite().nonnegative(),
  ready: z.boolean(),
});
type Manifest = z.infer<typeof ManifestSchema>;
const DAY_MS = 86400_000;
export async function videoToolsAvailable(
  probe: (binary: string) => Promise<unknown> = binary => exec(binary, ['-version'], { timeout: 5000, killSignal: 'SIGKILL' }),
): Promise<boolean> {
  try {
    await Promise.all([probe('ffmpeg'), probe('ffprobe')]);
    return true;
  } catch {
    return false;
  }
}

export class VideoStore {
  private tail: Promise<unknown> = Promise.resolve();
  get available() { return this.options.available; }
  constructor(readonly root: string, private readonly options: {
    available: boolean;
    now?: () => number;
    inUse?: (id: string) => boolean;
  }) {}

  private now() { return this.options.now?.() ?? Date.now(); }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work);
    this.tail = run.catch(() => {});
    return run;
  }
  private async touch(id: string) {
    const now = new Date(this.now());
    await utimes(join(this.root, id, 'manifest.json'), now, now);
  }

  command(input: VideoUploadCommand): Promise<VideoUploadReceipt> {
    const command = VideoUploadCommandSchema.parse(input);
    return this.serial(async () => {
      const receipt = await this.apply(command);
      if (command.action !== 'cancel') await this.touch(command.videoId);
      return receipt;
    });
  }
  private async manifest(id: string): Promise<Manifest> {
    VideoIdSchema.parse(id);
    try {
      return ManifestSchema.parse(JSON.parse(
        await readFile(join(this.root, id, 'manifest.json'), 'utf8'),
      ));
    } catch {
      throw new Error(
        'This video is no longer on the computer. Remove it and attach it again.',
      );
    }
  }

  /** Upload staging and analysis frames only; chat retains its own adopted clip. */
  sweep(): Promise<{ abandoned: number; caches: number }> {
    return this.serial(() => this.sweepIdle());
  }
  private async sweepIdle(keepId?: string): Promise<{ abandoned: number; caches: number }> {
    const removed = { abandoned: 0, caches: 0 };
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      const id = entry.name;
      if (!entry.isDirectory() || !VideoIdSchema.safeParse(id).success || this.options.inUse?.(id)) continue;
      const dir = join(this.root, id);
      const info = await lstat(join(dir, 'manifest.json')).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!info) {
        // Retry interrupted creation immediately only for the upload being resumed.
        if ((id === keepId || this.now() - (await stat(dir)).mtimeMs > DAY_MS)
          && (await readdir(dir)).every(name => name === 'upload.part' || name === 'manifest.tmp')) {
          await rm(dir, { recursive: true, force: true });
          removed.abandoned++;
        }
        continue;
      }
      if (id === keepId || !info.isFile()) continue;
      const m = await this.manifest(id).catch(() => undefined);
      if (!m || this.now() - Math.max(m.created, info.mtimeMs) <= (m.ready ? 7 : 1) * DAY_MS) continue;
      await rm(dir, { recursive: true, force: true });
      removed[m.ready ? 'caches' : 'abandoned']++;
    }
    return removed;
  }

  private async apply(c: VideoUploadCommand): Promise<VideoUploadReceipt> {
    const dir = join(this.root, c.videoId);
    const receipt = (offset: number, ready = false) => ({
      videoId: c.videoId,
      offset,
      ready,
    });
    if (c.action === 'cancel') {
      await rm(dir, { recursive: true, force: true });
      return receipt(0);
    }
    if (!this.available)
      throw new Error('Install ffmpeg on your computer to attach videos.');
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    if (c.action === 'start') {
      await this.sweepIdle(c.videoId);
      let used = 0,
        count = 0;
      for (const entry of await readdir(this.root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !VideoIdSchema.safeParse(entry.name).success) continue;
        const m = await this.manifest(entry.name).catch(() => undefined);
        if (!m) continue;
        used += m.size;
        count++;
      }
      const exists = await stat(dir).then(
        () => true,
        () => false,
      );
      if (!exists) {
        if (count >= 32 || used + c.size > 5 * VIDEO_MAX_BYTES)
          throw new Error(
            'Video storage is full on the computer. Try again after older uploads expire.',
          );
        await mkdir(dir, { mode: 0o700 });
        await writeFile(join(dir, 'upload.part'), '', {
          flag: 'wx',
          mode: 0o600,
        });
        await writeFile(
          join(dir, 'manifest.tmp'),
          JSON.stringify({
            name: c.name,
            size: c.size,
            created: this.now(),
            ready: false,
          }),
          { flag: 'wx', mode: 0o600 },
        );
        await rename(join(dir, 'manifest.tmp'), join(dir, 'manifest.json'));
      }
    }
    const m = await this.manifest(c.videoId);
    if (c.action === 'start' && (c.size !== m.size || c.name !== m.name))
      throw new Error('The video changed. Attach it again.');
    // Publication can precede its manifest if the daemon exits between the renames.
    if (
      !m.ready &&
      (await stat(join(dir, 'video.mp4')).then(
        () => true,
        () => false,
      ))
    ) {
      await inspectVideo(join(dir, 'video.mp4'));
      m.ready = true;
      await writeFile(join(dir, 'manifest.tmp'), JSON.stringify(m), {
        mode: 0o600,
      });
      await rename(join(dir, 'manifest.tmp'), join(dir, 'manifest.json'));
    }
    const path = join(dir, m.ready ? 'video.mp4' : 'upload.part');
    const offset = (await stat(path)).size;
    if (c.action === 'start') return receipt(offset, m.ready);
    if (c.action === 'chunk') {
      const data = Buffer.from(c.base64, 'base64');
      if (
        data.toString('base64') !== c.base64 ||
        !data.length ||
        c.offset + data.length > m.size
      )
        throw new Error('Invalid video chunk.');
      if (c.offset < offset) {
        const file = await open(path, 'r');
        try {
          const previous = Buffer.alloc(data.length);
          const read = await file.read(previous, 0, data.length, c.offset);
          if (read.bytesRead !== data.length || !previous.equals(data))
            throw new Error(
              'The retried video chunk differs. Attach the video again.',
            );
        } finally {
          await file.close();
        }
        return receipt(offset, m.ready);
      }
      if (m.ready || c.offset !== offset)
        throw new Error('Video upload position changed. Retry the upload.');
      const file = await open(path, 'a');
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      return receipt(offset + data.length);
    }
    if (m.ready) return receipt(offset, true);
    if (offset !== m.size)
      throw new Error('The video upload is incomplete. Retry it.');
    await inspectVideo(path);
    await rename(path, join(dir, 'video.mp4'));
    await writeFile(
      join(dir, 'manifest.tmp'),
      JSON.stringify({ ...m, ready: true }),
      { mode: 0o600 },
    );
    await rename(join(dir, 'manifest.tmp'), join(dir, 'manifest.json'));
    return receipt(offset, true);
  }

  resolve(id: string): Promise<{ path: string; name: string }> {
    return this.serial(async () => {
      const m = await this.manifest(id);
      if (!m.ready)
        throw new Error('Finish uploading the video before sending this message.');
      const path = join(this.root, id, 'video.mp4');
      if ((await stat(path)).size !== m.size)
        throw new Error('The saved video is incomplete. Attach it again.');
      await this.touch(id);
      return { path, name: m.name };
    });
  }
}

export async function inspectVideo(path: string) {
  const { stdout } = await exec(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
    { timeout: 20_000, maxBuffer: 1024 * 1024 },
  );
  const info = JSON.parse(stdout);
  const track = info.streams?.find(
    (s: { codec_type: string }) => s.codec_type === 'video',
  );
  const duration = Number(info.format?.duration);
  const [num = 0, den = 0] = String(track?.avg_frame_rate)
    .split('/')
    .map(Number);
  const fps = num / den;
  const width = Number(track?.width),
    height = Number(track?.height);
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > VIDEO_MAX_SECONDS + 0.1 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 30.1 ||
    !width ||
    !height ||
    Math.max(width, height) > 1920 ||
    Math.min(width, height) > 1080 ||
    !String(info.format?.format_name).split(',').includes('mp4')
  )
    throw new Error('Use an MP4 video of up to 2 minutes, 1080p and 30 fps.');
  return {
    duration,
    width,
    height,
    fps,
    audio: info.streams.some(
      (s: { codec_type: string }) => s.codec_type === 'audio',
    ),
  };
}
