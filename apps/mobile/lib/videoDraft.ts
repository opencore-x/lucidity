import { FILE_UPLOAD_MAX_BYTES, HarnessFileSchema } from '@lucidity/shared';
import { validateDocumentInfo } from './documentValidation';
import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import type { AttachmentEcho, ComposerVideo } from './videoTypes';
import { useComputerDraftStore } from '@/stores/computerDraftStore';

export async function validateLocalVideo(video: ComposerVideo) {
  const info = await FileSystem.getInfoAsync(video.uri);
  if (!info.exists || info.size !== video.size)
    throw new Error('The local video is no longer available. Attach it again.');
}

export async function validateLocalDocument(uri: string, uploaded = false) {
  const info = await FileSystem.getInfoAsync(uri);
  validateDocumentInfo(info, uploaded ? FILE_UPLOAD_MAX_BYTES : undefined);
}

/** A retry returns through the composer so the file is rechecked and upload can resume. */
export async function restoreVideoDraft(
  key: string,
  text: string,
  images: AttachmentEcho[],
  codeReply?: import('./codeMessageReply').CodeReplyDraft,
) {
  const account = useComputerDraftStore.getState().account;
  const check = () => {
    const store = useComputerDraftStore.getState();
    if (store.account !== account || !store.hydrated)
      throw new Error('Wait for your drafts to load.');
    const draft = store.drafts[key];
    if (draft?.text || draft?.images?.length || draft?.codeReply)
      throw new Error(
        'Review the attachments in your current draft, or clear it before retrying this message.',
      );
  };
  try {
    check();
    const attachments = await Promise.all(
      images.map(async (image) => {
        if (image.video) await validateLocalVideo(image.video);
        if (image.file) await validateLocalDocument(image.uri, !!image.upload);
        if (image.upload) return { ...image, file: image.file ? { ...image.file, dataBase64: '' } : undefined, mediaType: 'image/jpeg' as const, dataBase64: '' };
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
      .put(key, { text, images: attachments, codeReply, restoredAt: Date.now() });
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
