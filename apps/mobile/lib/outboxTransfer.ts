import * as FileSystem from 'expo-file-system/legacy';
import { uuidv7 } from 'uuidv7';
import { transferFiles } from './fileUpload';
import { transferVideos } from './videoUpload';
import { OutboxRejected } from './outbox';
import type { ComposerImage } from './imageAttachments';
import type { ComposerFile } from './videoTypes';
import type { LucidRoomClient } from './roomClient';

export const isPhoto = (image: ComposerImage) => !image.file && !image.upload && !image.video;

/** Fix each photo's upload id before the first transfer, so retries and resends name the same file. */
export function withUploadIds(images: ComposerImage[]): ComposerImage[] {
  return images.map((image) =>
    isPhoto(image) && !image.imageUpload ? { ...image, imageUpload: { fileId: uuidv7() } } : image
  );
}

const read = (item: { uri: string }, position: number, length: number) =>
  FileSystem.readAsStringAsync(item.uri, {
    encoding: FileSystem.EncodingType.Base64,
    position,
    length,
  });

const percent = (name: string, fraction: number) =>
  fraction === 1 ? `Checking ${name}…` : `Uploading ${name}… ${Math.round(fraction * 100)}%`;

/** A queued photo can outlive its cache file. The draft still holds the bytes. */
async function photoFile(image: ComposerImage, computerId: string): Promise<ComposerFile> {
  const fileId = image.imageUpload!.fileId;
  let uri = image.uri;
  if (!(await FileSystem.getInfoAsync(uri)).exists) {
    uri = `${FileSystem.cacheDirectory}outbox-${fileId}.jpg`;
    await FileSystem.writeAsStringAsync(uri, image.dataBase64, {
      encoding: FileSystem.EncodingType.Base64,
    });
  }
  const info = await FileSystem.getInfoAsync(uri, { md5: true });
  if (!info.exists || !info.md5 || !info.size)
    throw new OutboxRejected('A photo is no longer on this phone. Attach it again.');
  return {
    fileId,
    uri,
    computerId,
    name: 'Image.jpg',
    mediaType: image.mediaType,
    size: info.size,
    md5: info.md5,
  };
}

/** Send one attachment's bytes. A finished upload answers `start` as ready, so repeating is cheap. */
export async function transferAttachment(
  client: LucidRoomClient,
  image: ComposerImage,
  computerId: string,
  assertActive: () => void,
  progress: (text: string) => void
) {
  const video = image.video;
  if (video) {
    const availability = client.availability('video-upload');
    if (!availability.canSend) throw new Error(availability.detail);
    await transferVideos([video], {
      assertActive,
      request: (command) => client.uploadVideo(command),
      validate: async (item) => {
        const info = await FileSystem.getInfoAsync(item.uri);
        if (!info.exists || info.size !== item.size)
          throw new OutboxRejected('A local video is missing or changed. Attach it again.');
      },
      read,
      progress: (_index, _total, fraction) => progress(percent(video.name, fraction)),
    });
    return;
  }
  if (!image.upload && !image.imageUpload) return;
  const availability = client.availability('file-upload');
  if (!availability.canSend) throw new Error(availability.detail);
  const file = image.upload ?? (await photoFile(image, computerId));
  await transferFiles([file], {
    assertActive,
    request: (command) => client.uploadFile(command),
    validate: async (item) => {
      const info = await FileSystem.getInfoAsync(item.uri, { md5: true });
      if (!info.exists || info.size !== item.size || info.md5 !== item.md5)
        throw new OutboxRejected('A local file is missing or changed. Attach it again.');
    },
    read,
    progress: (_index, _total, fraction) =>
      progress(percent(image.upload ? file.name : 'photo', fraction)),
  });
}
