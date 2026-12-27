import { HarnessFileSchema } from '@lucidity/shared';
import { queuedDraftRestricted } from './chat-transcript';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { ComposerImage } from './imageAttachments';

export interface QueuedDraft {
  text: string;
  images: ComposerImage[];
}

/** Keep the queued turn intact until its attachments are readable and cancellation is accepted. */
export async function takeQueuedDraft({
  id,
  messages,
  readImage,
  validateVideo,
  validateFile,
  assertDraftAvailable,
  cancel,
}: {
  id: string;
  messages: AskMessage[];
  readImage: (uri: string) => Promise<string>;
  validateVideo?: (video: import('./videoTypes').ComposerVideo) => Promise<void>;
  validateFile?: (uri: string, uploaded?: boolean) => Promise<void>;
  assertDraftAvailable: () => void;
  cancel: (id: string) => Promise<void>;
}): Promise<QueuedDraft> {
  assertDraftAvailable();
  const at = messages.findIndex((message) => message.id === id);
  const turn = messages[at];
  const user = messages[at - 1];
  if (turn?.state !== 'queued' || turn.observed || user?.role !== 'user')
    throw new Error('This message is no longer queued.');
  if (queuedDraftRestricted(messages, id)) throw new Error('You can leave this message queued or remove it.');
  if (user.replyTo) throw new Error('Keep the reference by sending this reply as queued, or cancel it and select Reply again.');
  const images = await Promise.all(
    (user.images ?? []).map(async ({ uri, video, file, upload }): Promise<ComposerImage> => {
      if (video) await validateVideo?.(video);
      if (file) await validateFile?.(uri, !!upload);
      if (upload) return { uri, upload, mediaType: 'image/jpeg', dataBase64: '', file: file ? { ...file, dataBase64: '' } : undefined };
      const dataBase64 = await readImage(uri);
      if (!dataBase64) throw new Error('The attached photo is no longer available.');
      if (file) return { uri, mediaType: 'image/jpeg', dataBase64: '', file: HarnessFileSchema.parse({ ...file, dataBase64 }) };
      // Photos and video thumbnails are converted to JPEG before their first submission.
      return { uri, ...(video ? { video } : {}), mediaType: 'image/jpeg', dataBase64 };
    })
  );
  assertDraftAvailable();
  await cancel(id);
  return { text: user.text, images };
}
