import { createHash, type Hash } from 'node:crypto';
import { retryAttachmentTransfer, uploadAttachment } from './attachmentUpload.js';
import { uuidv7 } from 'uuidv7';
import { FileUploadMetadataSchema, FileUploadReceiptSchema,
  type FileUploadCommand, type FileUploadMetadata, type FileUploadReceipt } from '@lucidity/shared';
import { DocumentStageCommandSchema, type DocumentStageCommand, type UploadedDocument } from './documentTypes.js';

type Staged = {
  identity: string; metadata: Omit<FileUploadMetadata, 'md5'>; hash: Hash;
  chunks: Buffer[]; offset: number; touched: number;
  ready?: UploadedDocument; uploading?: Promise<UploadedDocument>;
};

/** Renderer bytes arrive in bounded chunks. Only verified file IDs cross the chat relay. */
export class DocumentUploads {
  private staged = new Map<string, Staged>();
  constructor(private identity: () => string | undefined,
    private request: (command: FileUploadCommand) => Promise<FileUploadReceipt>) {}

  clear(): void { this.staged.clear(); }

  async stage(input: DocumentStageCommand): Promise<{ fileId: string; document?: UploadedDocument }> {
    const command = DocumentStageCommandSchema.parse(input), identity = this.identity();
    if (!identity) throw new Error('Connect to your paired computer before attaching files.');
    if (command.action === 'start') {
      for (const [id, item] of this.staged)
        if (!item.uploading && (item.ready || item.identity !== identity || Date.now() - item.touched > 60 * 60_000)) this.staged.delete(id);
      if (this.staged.size >= 32 || [...this.staged.values()].reduce((sum, item) => sum + (item.ready ? 0 : item.metadata.size), 0) + command.size > 600 * 1024 * 1024)
        throw new Error('Too many files are being prepared. Finish or remove an attachment first.');
      const fileId = uuidv7();
      this.staged.set(fileId, { identity, metadata: { fileId, name: command.name, mediaType: command.mediaType, size: command.size },
        hash: createHash('md5'), chunks: [], offset: 0, touched: Date.now() });
      return { fileId };
    }
    const item = this.staged.get(command.fileId);
    if (!item || item.identity !== identity) throw new Error('This attachment belongs to a different connection. Attach it again.');
    item.touched = Date.now();
    if (command.action === 'cancel') {
      if (item.uploading) throw new Error('The file is still uploading.');
      this.staged.delete(command.fileId);
      return { fileId: command.fileId };
    }
    if (command.action === 'chunk') {
      if (item.uploading || item.ready) throw new Error('This attachment has already been prepared.');
      const bytes = Buffer.from(command.base64, 'base64');
      if (bytes.toString('base64') !== command.base64 || command.offset !== item.offset || item.offset + bytes.length > item.metadata.size)
        throw new Error('The local file changed. Attach it again.');
      item.chunks.push(bytes); item.hash.update(bytes); item.offset += bytes.length;
      return { fileId: command.fileId };
    }
    if (item.offset !== item.metadata.size) throw new Error('The attachment is incomplete. Attach it again.');
    if (item.ready) return { fileId: command.fileId, document: item.ready };
    item.uploading ??= this.upload(item).finally(() => { item.uploading = undefined; });
    return { fileId: command.fileId, document: await item.uploading };
  }

  private async upload(item: Staged): Promise<UploadedDocument> {
    const metadata = FileUploadMetadataSchema.parse({ ...item.metadata, md5: item.hash.copy().digest('hex') });
    const check = () => { if (item.identity !== this.identity()) throw new Error('The paired computer or account changed. Attach the file again.'); };
    await uploadAttachment(metadata, { request: this.request, assertActive: check,
      read: (offset, length) => {
        const slices: Buffer[] = [];
        let position = 0;
        for (const bytes of item.chunks) {
          const end = position + bytes.length;
          if (end > offset && position < offset + length)
            slices.push(bytes.subarray(Math.max(0, offset - position), Math.min(bytes.length, offset + length - position)));
          position = end;
          if (position >= offset + length) break;
        }
        return slices.length === 1 ? slices[0]! : Buffer.concat(slices);
      },
    });
    item.ready = { ...metadata, identity: item.identity };
    item.chunks = [];
    return item.ready;
  }

  async verify(documents: UploadedDocument[]): Promise<void> {
    for (const document of documents) {
      if (document.identity !== this.identity()) throw new Error('This file belongs to a different computer or account. Attach it again.');
      const metadata = FileUploadMetadataSchema.parse(document);
      const receipt = await retryAttachmentTransfer(async () => {
        if (document.identity !== this.identity()) throw new Error('The paired computer or account changed. Attach the file again.');
        return FileUploadReceiptSchema.parse(await this.request({ action: 'start', ...metadata }));
      });
      if (document.identity !== this.identity()) throw new Error('The paired computer or account changed.');
      if (receipt.fileId !== metadata.fileId || !receipt.ready || receipt.offset !== metadata.size)
        throw new Error(`${metadata.name} is no longer ready on the computer. Attach it again.`);
    }
  }
}
