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
  assertDraftAvailable,
  cancel,
}: {
  id: string;
  messages: AskMessage[];
  readImage: (uri: string) => Promise<string>;
  assertDraftAvailable: () => void;
  cancel: (id: string) => Promise<void>;
}): Promise<QueuedDraft> {
  assertDraftAvailable();
  const at = messages.findIndex((message) => message.id === id);
  const turn = messages[at];
  const user = messages[at - 1];
  if (turn?.state !== 'queued' || turn.observed || user?.role !== 'user')
    throw new Error('This message is no longer queued.');
  const images = await Promise.all(
    (user.images ?? []).map(async ({ uri }): Promise<ComposerImage> => {
      const dataBase64 = await readImage(uri);
      if (!dataBase64) throw new Error('The attached photo is no longer available.');
      // All composer attachments are converted to JPEG before their first submission.
      return { uri, mediaType: 'image/jpeg', dataBase64 };
    })
  );
  assertDraftAvailable();
  await cancel(id);
  return { text: user.text, images };
}
