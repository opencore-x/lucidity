import { FILE_MAX_BYTES, HarnessFileSchema } from '@lucidity/shared';
import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import type { AttachmentEcho, ComposerVideo } from './videoTypes';
import { useComputerDraftStore } from '@/stores/computerDraftStore';

export async function validateLocalVideo(video: ComposerVideo) {
  const info = await FileSystem.getInfoAsync(video.uri);
  if (!info.exists || info.size !== video.size)
    throw new Error('The local video is no longer available. Attach it again.');
}

export async function validateLocalDocument(uri: string) {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || info.isDirectory || !info.size || info.size > FILE_MAX_BYTES)
    throw new Error('The local document is missing, empty, or larger than 3 MB. Attach it again.');
}

/** A retry returns through the composer so the file is rechecked and upload can resume. */
export async function restoreVideoDraft(
  key: string,
  text: string,
  images: AttachmentEcho[],
) {
  const account = useComputerDraftStore.getState().account;
  const check = () => {
    const store = useComputerDraftStore.getState();
    if (store.account !== account || !store.hydrated)
      throw new Error('Wait for your drafts to load.');
    const draft = store.drafts[key];
    if (draft?.text || draft?.images?.length)
      throw new Error(
        'Review the attachments in your current draft, or clear it before retrying this message.',
      );
  };
  try {
    check();
    const attachments = await Promise.all(
      images.map(async (image) => {
        if (image.video) await validateLocalVideo(image.video);
        if (image.file) await validateLocalDocument(image.uri);
        const dataBase64 = await FileSystem.readAsStringAsync(image.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        return { ...image, dataBase64: image.file ? '' : dataBase64, mediaType: 'image/jpeg' as const,
          file: image.file ? HarnessFileSchema.parse({ ...image.file, dataBase64 }) : undefined };
      }),
    );
    check();
    useComputerDraftStore
      .getState()
      .put(key, { text, images: attachments, restoredAt: Date.now() });
    Alert.alert(
      'Attachments ready to retry',
      'Review the draft and tap Send. The upload will resume if needed.',
    );
  } catch (error) {
    Alert.alert(
      'Attachments not sent',
      error instanceof Error ? error.message : 'Attach the files again.',
    );
  }
}
