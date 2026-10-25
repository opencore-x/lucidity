import {
  VIDEO_CHUNK_BYTES,
  type VideoUploadCommand,
  type VideoUploadReceipt,
} from '@lucidity/shared';
import type { ComposerVideo } from './videoTypes';

/** Only one bounded chunk is in JS memory; every acknowledgement is checked before advancing. */
export async function transferVideo(
  video: ComposerVideo,
  io: {
    request: (command: VideoUploadCommand) => Promise<VideoUploadReceipt>;
    read: (offset: number, length: number) => Promise<string>;
    assertActive: () => void;
    progress: (fraction: number) => void;
  },
) {
  io.assertActive();
  let receipt = await io.request({
    action: 'start',
    videoId: video.id,
    name: video.name,
    size: video.size,
  });
  if (
    receipt.videoId !== video.id ||
    receipt.offset > video.size ||
    (receipt.ready && receipt.offset !== video.size)
  )
    throw new Error('Invalid video upload receipt.');
  while (!receipt.ready && receipt.offset < video.size) {
    io.assertActive();
    const length = Math.min(VIDEO_CHUNK_BYTES, video.size - receipt.offset);
    const base64 = await io.read(receipt.offset, length);
    io.assertActive();
    const next = await io.request({
      action: 'chunk',
      videoId: video.id,
      offset: receipt.offset,
      base64,
    });
    if (
      next.videoId !== video.id ||
      next.offset !== receipt.offset + length ||
      next.ready
    )
      throw new Error('The upload position changed. Tap Send to retry.');
    receipt = next;
    io.progress(receipt.offset / video.size);
  }
  io.assertActive();
  if (!receipt.ready)
    receipt = await io.request({ action: 'finish', videoId: video.id });
  if (
    receipt.videoId !== video.id ||
    !receipt.ready ||
    receipt.offset !== video.size
  )
    throw new Error(
      'The computer did not confirm the video. Tap Send to retry.',
    );
  io.assertActive();
}
