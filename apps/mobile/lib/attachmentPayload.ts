import type { ComposerVideo } from './videoTypes';
import type { HarnessFile, HarnessImage } from '@lucidity/shared';

/** Video thumbnails remain vision inputs; documents must never become empty image payloads. */
export function attachmentPayload(
  attachments?: (HarnessImage & { video?: { id: string }; file?: HarnessFile; upload?: { fileId: string }; imageUpload?: { fileId: string } })[]
) {
  return {
    images: attachments
      ?.filter((item) => !item.file && !item.upload && !item.imageUpload)
      .map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })),
    videos: attachments?.flatMap((item) => (item.video ? [item.video.id] : [])),
    ...(attachments?.some(item => item.imageUpload) ? { uploadedImages: attachments.flatMap(item => item.imageUpload ? [item.imageUpload.fileId] : []) } : {}),
    files: attachments?.flatMap((item) => (item.file && !item.upload ? [item.file] : [])),
    ...(attachments?.some(item => item.upload) ? { uploadedFiles: attachments.flatMap(item => item.upload ? [item.upload.fileId] : []) } : {}),
  };
}

/** Preserve only display metadata in history, not another copy of a document's base64 bytes. */
export function attachmentEcho(item: { uri: string; video?: ComposerVideo; file?: HarnessFile; upload?: import('./videoTypes').ComposerFile }) {
  return {
    uri: item.uri,
    video: item.video,
    ...(item.upload ? { upload: item.upload } : {}),
    file: item.file ? { name: item.file.name, mediaType: item.file.mediaType } : undefined,
  };
}

export function attachmentKind(mime = '', name = ''): 'image' | 'video' | 'file' {
  if (mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(name))
    return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name)) return 'video';
  return 'file';
}
