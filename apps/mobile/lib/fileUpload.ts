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
    while (!receipt.ready && receipt.offset < file.size) {
      io.assertActive();
      const length = Math.min(FILE_UPLOAD_CHUNK_BYTES, file.size - receipt.offset);
      const base64 = await io.read(file, receipt.offset, length);
      // A short read must not be acknowledged as the requested length.
      const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
      if (base64.length / 4 * 3 - padding !== length) throw new Error('The local file changed. Attach it again.');
      io.assertActive();
      const next = check(await io.request({ action: 'chunk', fileId: file.fileId, offset: receipt.offset, base64 }));
      if (next.offset !== receipt.offset + length || next.ready)
        throw new Error('The upload position changed. Tap Send to retry.');
      receipt = next;
      io.progress(index, files.length, receipt.offset / file.size);
    }
    io.assertActive();
    if (!receipt.ready) receipt = check(await io.request({ action: 'finish', fileId: file.fileId }));
    if (!receipt.ready || receipt.offset !== file.size)
      throw new Error('The computer did not confirm the file. Tap Send to retry.');
    io.assertActive();
  }
}
