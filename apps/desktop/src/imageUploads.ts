import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { uploadAttachment } from './attachmentUpload.js';
import { type HarnessImage, type FileUploadCommand, type FileUploadReceipt } from '@lucidity/shared';

/** Draft photo preparation, joined by Send before submitting durable references. */
export class ImageUploads {
  private cache = new Map<string, { id: string; ready: boolean; at: number; promise: Promise<void> }>();
  constructor(private identity: () => string | undefined,
    private request: (command: FileUploadCommand) => Promise<FileUploadReceipt>) {}
  private key(identity: string, image: HarnessImage) {
    return `${identity}:${createHash('sha256').update(JSON.stringify(image)).digest('hex')}`;
  }
  ready(images: HarnessImage[]): string[] | undefined {
    const identity = this.identity();
    if (!identity || !images.length) return;
    const entries = images.map(image => this.cache.get(this.key(identity, image)));
    return entries.every(item => item?.ready && Date.now() - item.at < 60 * 60_000) ? entries.map(item => item!.id) : undefined;
  }
  async prepare(images: HarnessImage[]) {
    const identity = this.identity();
    if (!identity) return;
    for (const image of images) {
      const key = this.key(identity, image), old = this.cache.get(key);
      if (old && Date.now() - old.at < 60 * 60_000) { await old.promise; continue; }
      const item = { id: uuidv7(), ready: false, at: Date.now(), promise: Promise.resolve() };
      this.cache.set(key, item);
      if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
      item.promise = this.upload(identity, image, item.id).then(() => { item.ready = true; })
        .catch(error => { if (this.cache.get(key) === item) this.cache.delete(key); throw error; });
      await item.promise;
    }
  }
  private async upload(identity: string, image: HarnessImage, fileId: string) {
    const bytes = Buffer.from(image.dataBase64, 'base64');
    const assertActive = () => { if (identity !== this.identity()) throw new Error('The paired computer or account changed.'); };
    const extension = image.mediaType.split('/')[1];
    await uploadAttachment({ fileId, name: image.name?.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180) || `Image.${extension}`,
      mediaType: image.mediaType, size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') },
      { request: this.request, assertActive, read: (offset, length) => bytes.subarray(offset, offset + length) });
  }
}
