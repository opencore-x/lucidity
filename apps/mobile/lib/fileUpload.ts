import { FILE_UPLOAD_CHUNK_BYTES, FILE_MAX_COUNT, FileUploadMetadataSchema, FileUploadReceiptSchema,
  type FileUploadCommand, type FileUploadReceipt } from '@lucidity/shared';
import type { ComposerFile } from './videoTypes';

export async function transferFiles(files: ComposerFile[], io: {
  request: (command: FileUploadCommand) => Promise<FileUploadReceipt>;
  read: (file: ComposerFile, offset: number, length: number) => Promise<string>;
  validate: (file: ComposerFile) => Promise<void>;
  assertActive: () => void;
  progress: (index: number, total: number, fraction: number) => void;
}) {
  if (files.length > FILE_MAX_COUNT) throw new Error(`Attach up to ${FILE_MAX_COUNT} files per message.`);
  for (const file of files) { io.assertActive(); await io.validate(file); }
  for (const [index, file] of files.entries()) {
    io.assertActive();
    io.progress(index, files.length, 0);
    const meta = FileUploadMetadataSchema.parse(file);
    const check = (value: FileUploadReceipt) => {
      const receipt = FileUploadReceiptSchema.parse(value);
      if (receipt.fileId !== file.fileId || receipt.offset > file.size || (receipt.ready && receipt.offset !== file.size))
        throw new Error('Invalid file upload receipt. Tap Send to retry.');
      return receipt;
    };
    let receipt = check(await io.request({ action: 'start', ...meta }));
    const chunkBytes = receipt.chunkBytes ?? FILE_UPLOAD_CHUNK_BYTES;
    const depth = Math.min(receipt.inFlight ?? 1, 4);
    while (!receipt.ready && receipt.offset < file.size) {
      const batch: Promise<FileUploadReceipt>[] = [];
      let offset = receipt.offset;
      try {
        for (let slot = 0; slot < depth && offset < file.size; slot++) {
          io.assertActive();
          const start = offset, length = Math.min(chunkBytes, file.size - start);
          const base64 = await io.read(file, start, length);
          const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
          if (base64.length / 4 * 3 - padding !== length) throw new Error('The local file changed. Attach it again.');
          io.assertActive();
          const response = io.request({ action: 'chunk', fileId: file.fileId, offset: start, base64 }).then(value => {
            const next = check(value);
            if (next.offset !== start + length || next.ready) throw new Error('The upload position changed. Tap Send to retry.');
            return next;
          });
          void response.catch(() => {});
          batch.push(response);
          offset += length;
        }
        const results = await Promise.all(batch);
        receipt = results[results.length - 1]!;
      } catch (error) {
        // Drain outstanding slices before a retry can ask for the durable offset.
        await Promise.allSettled(batch);
        throw error;
      }
      io.assertActive();
      io.progress(index, files.length, receipt.offset / file.size);
    }
    io.assertActive();
    if (!receipt.ready) receipt = check(await io.request({ action: 'finish', fileId: file.fileId }));
    if (!receipt.ready || receipt.offset !== file.size)
      throw new Error('The computer did not confirm the file. Tap Send to retry.');
    io.assertActive();
  }
}
