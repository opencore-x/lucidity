import type { ComposerVideo } from './videoTypes';
import type { HarnessFile, HarnessImage } from '@lucidity/shared';

/** Video thumbnails remain vision inputs; documents must never become empty image payloads. */
export function attachmentPayload(
  attachments?: (HarnessImage & { video?: { id: string }; file?: HarnessFile })[]
) {
  return {
    images: attachments
      ?.filter((item) => !item.file)
      .map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })),
    videos: attachments?.flatMap((item) => (item.video ? [item.video.id] : [])),
    files: attachments?.flatMap((item) => (item.file ? [item.file] : [])),
  };
}

/** Preserve only display metadata in history, not another copy of a document's base64 bytes. */
export function attachmentEcho(item: { uri: string; video?: ComposerVideo; file?: HarnessFile }) {
  return {
    uri: item.uri,
    video: item.video,
    file: item.file ? { name: item.file.name, mediaType: item.file.mediaType } : undefined,
  };
}

export function attachmentKind(mime = '', name = ''): 'image' | 'video' | 'file' {
  if (mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(name))
    return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name)) return 'video';
  return 'file';
}
