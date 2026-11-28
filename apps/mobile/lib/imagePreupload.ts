import * as FileSystem from 'expo-file-system/legacy';
import { uuidv7 } from 'uuidv7';
import { getSharedRoomClient } from './roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { transferFiles } from './fileUpload';
import type { ComposerImage } from './imageAttachments';

const uploads = new WeakMap<ComposerImage, { identity: string; fileId: string; ready: boolean; at: number; promise: Promise<void> }>();
const identity = () => {
  const account = useComputerDraftStore.getState().account;
  const state = useComputerStore.getState();
  const computer = state.presence?.computer?.id;
  return account && state.account === account && computer ? JSON.stringify([account, computer]) : undefined;
};

/** Start while composing; Send joins the same upload before submitting references. */
export async function preuploadImages(images: ComposerImage[]) {
  const client = getSharedRoomClient(), scope = identity();
  if (!scope || !client?.availability('image-uploads').canSend) return;
  for (const image of images) {
    if (image.file || image.upload || image.video) continue;
    const previous = uploads.get(image);
    if (previous?.identity === scope && Date.now() - previous.at < 60 * 60_000) { await previous.promise; continue; }
    const entry = { identity: scope, fileId: uuidv7(), ready: false, at: Date.now(), promise: Promise.resolve() };
    uploads.set(image, entry);
    const assertActive = () => { if (identity() !== scope || client !== getSharedRoomClient()) throw new Error('The paired computer or account changed.'); };
    entry.promise = (async () => {
      assertActive();
      const info = await FileSystem.getInfoAsync(image.uri, { md5: true });
      if (!info.exists || !info.md5 || !info.size) throw new Error('The prepared image is unavailable.');
      const file = { fileId: entry.fileId, uri: image.uri, computerId: useComputerStore.getState().presence!.computer!.id,
        name: 'Image.jpg', mediaType: image.mediaType, size: info.size, md5: info.md5 };
      await transferFiles([file], { assertActive, request: command => client.uploadFile(command),
        validate: async () => {
          const current = await FileSystem.readAsStringAsync(image.uri, { encoding: FileSystem.EncodingType.Base64 });
          if (current !== image.dataBase64) throw new Error('The prepared image changed.');
        },
        read: (item, position, length) => FileSystem.readAsStringAsync(item.uri, { encoding: FileSystem.EncodingType.Base64, position, length }),
        progress: () => {},
      });
      entry.ready = true;
    })().catch(error => { if (uploads.get(image) === entry) uploads.delete(image); throw error; });
    await entry.promise;
  }
}

/** Use references only for a complete set, preserving the original image order. */
export function withPreparedImages(images: ComposerImage[]): ComposerImage[] {
  const fallback = () => images.some(image => image.imageUpload)
    ? images.map(image => ({ ...image, imageUpload: undefined })) : images;
  if (!images.length) return fallback();
  const scope = identity();
  if (!scope || !getSharedRoomClient()?.availability('image-uploads').canSend) return fallback();
  const photos = images.filter(image => !image.file && !image.upload && !image.video);
  if (!photos.every(image => { const entry = uploads.get(image); return entry?.ready && entry.identity === scope && Date.now() - entry.at < 60 * 60_000; })) return fallback();
  return images.map(image => photos.includes(image) ? { ...image, imageUpload: { fileId: uploads.get(image)!.fileId } } : image);
}

/** New chats always retain photo references, including mixed file selections. */
export async function prepareImagesForSend(images: ComposerImage[]) {
  const photos = images.filter(image => !image.file && !image.upload && !image.video);
  if (!photos.length) return;
  const scope = identity();
  if (!scope || !getSharedRoomClient()?.availability('chat-attachments').canSend)
    throw new Error('Connect to an updated computer to send attachments.');
  await preuploadImages(photos);
  if (identity() !== scope || photos.some(image => !uploads.get(image)?.ready))
    throw new Error('The attachments changed. Review your draft and send again.');
}
