import {
  FILE_UPLOAD_CHUNK_BYTES,
  FileUploadReceiptSchema,
  type FileUploadCommand,
  type FileUploadMetadata,
  type FileUploadReceipt,
} from '@lucidity/shared';

export class AttachmentConnectionError extends Error {
  constructor(cause?: unknown, responseTimedOut = false) {
    const problem = responseTimedOut ? 'Your computer did not confirm the upload.' : 'Connection dropped during the upload.';
    super(`${problem} Your message was not sent. Try Send again once your computer reconnects.`, { cause });
  }
}

export async function retryAttachmentTransfer<T>(transfer: () => Promise<T>): Promise<T> {
  const delays = [500, 1500];
  for (let attempt = 0; ; attempt++) {
    try {
      return await transfer();
    } catch (error) {
      const delay = delays[attempt];
      if (!(error instanceof AttachmentConnectionError) || delay === undefined) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

interface UploadIO {
  request(command: FileUploadCommand): Promise<FileUploadReceipt>;
  read(offset: number, length: number): Buffer;
  assertActive(): void;
}

/** Resume from the stored offset after the last batch's pending requests drain. */
export function uploadAttachment(metadata: FileUploadMetadata, io: UploadIO): Promise<void> {
  return retryAttachmentTransfer(() => uploadFromStoredOffset(metadata, io));
}

async function uploadFromStoredOffset(metadata: FileUploadMetadata, io: UploadIO): Promise<void> {
  const request = async (command: FileUploadCommand) => {
    io.assertActive();
    const receipt = FileUploadReceiptSchema.parse(await io.request(command));
    io.assertActive();
    if (
      receipt.fileId !== metadata.fileId ||
      receipt.offset > metadata.size ||
      (receipt.ready && receipt.offset !== metadata.size)
    )
      throw new Error('Invalid file upload receipt.');
    return receipt;
  };
  let receipt = await request({ action: 'start', ...metadata });
  const chunkBytes = receipt.chunkBytes ?? FILE_UPLOAD_CHUNK_BYTES;
  const depth = Math.min(receipt.inFlight ?? 1, 4);
  while (!receipt.ready && receipt.offset < metadata.size) {
    const batch: Promise<FileUploadReceipt>[] = [];
    let offset = receipt.offset;
    try {
      for (let slot = 0; slot < depth && offset < metadata.size; slot++) {
        io.assertActive();
        const start = offset,
          length = Math.min(chunkBytes, metadata.size - start);
        const bytes = io.read(start, length);
        if (bytes.length !== length) throw new Error('The attachment changed. Attach it again.');
        const next = request({
          action: 'chunk',
          fileId: metadata.fileId,
          offset: start,
          base64: bytes.toString('base64'),
        }).then((result) => {
          if (result.offset !== start + length || result.ready)
            throw new Error('File upload position changed.');
          return result;
        });
        void next.catch(() => {});
        batch.push(next);
        offset += length;
      }
      receipt = (await Promise.all(batch)).at(-1)!;
    } catch (error) {
      await Promise.allSettled(batch);
      throw error;
    }
  }
  if (!receipt.ready) receipt = await request({ action: 'finish', fileId: metadata.fileId });
  if (!receipt.ready) throw new Error('The computer has not confirmed this attachment.');
}
