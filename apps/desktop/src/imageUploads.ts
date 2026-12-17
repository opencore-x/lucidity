import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { AttachmentConnectionError, uploadAttachment } from './attachmentUpload.js';
import { type HarnessImage, type FileUploadCommand, type FileUploadReceipt } from '@lucidity/shared';

type ImageUpload = {
  id: string; ready: boolean; touched: number; promise?: Promise<void>;
  recovery: { interrupted: boolean };
};
type UploadScope = { identity: string; cache: Map<string, ImageUpload> };
const READY_MS = 60 * 60_000;
// The daemon keeps unfinished uploads and unreferenced photos for a day.
const RESUME_MS = 24 * READY_MS;
const MAX_CACHED_IMAGES = 64;

/** Draft photo preparation, joined by Send before submitting durable references. */
export class ImageUploads {
  private scope?: UploadScope;
  constructor(private identity: () => string | undefined,
    private request: (command: FileUploadCommand) => Promise<FileUploadReceipt>) {}

  private currentScope() {
    const identity = this.identity();
    if (identity !== this.scope?.identity)
      this.scope = identity ? { identity, cache: new Map() } : undefined;
    return this.scope;
  }
  private key(image: HarnessImage) {
    return createHash('sha256').update(JSON.stringify(image)).digest('hex');
  }
  ready(images: HarnessImage[]): string[] | undefined {
    const scope = this.currentScope();
    if (!scope || !images.length) return;
    const entries = images.map(image => scope.cache.get(this.key(image)));
    return entries.every(item => item?.ready && Date.now() - item.touched < READY_MS)
      ? entries.map(item => item!.id) : undefined;
  }
  async prepare(images: HarnessImage[]) {
    const scope = this.currentScope();
    if (!scope) return;
    const assertActive = () => {
      if (scope !== this.currentScope()) throw new Error('The paired computer or account changed.');
    };
    for (const image of images) {
      assertActive();
      const key = this.key(image);
      const item = this.entry(scope.cache, key);
      if (item.ready) continue;
      item.promise ??= this.upload(image, item, assertActive)
        .then(() => { item.ready = true; })
        .catch(error => {
          if (!(error instanceof AttachmentConnectionError)) scope.cache.delete(key);
          throw error;
        })
        .finally(() => { item.promise = undefined; item.touched = Date.now(); });
      await item.promise;
    }
  }

  private entry(cache: UploadScope['cache'], key: string): ImageUpload {
    const old = cache.get(key);
    const now = Date.now();
    if (old?.promise || (old && now - old.touched < (old.ready ? READY_MS : RESUME_MS))) return old;
    cache.delete(key);
    if (cache.size >= MAX_CACHED_IMAGES) {
      const idle = [...cache].find(([, item]) => !item.promise);
      if (!idle) throw new Error('Too many images are being prepared. Try again after an upload finishes.');
      cache.delete(idle[0]);
    }
    const item = { id: uuidv7(), ready: false, touched: now, recovery: { interrupted: false } };
    cache.set(key, item);
    return item;
  }

  private async upload(image: HarnessImage, item: ImageUpload, assertActive: () => void) {
    const bytes = Buffer.from(image.dataBase64, 'base64');
    const extension = image.mediaType.split('/')[1];
    await uploadAttachment({ fileId: item.id, name: image.name?.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180) || `Image.${extension}`,
      mediaType: image.mediaType, size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') },
      { request: this.request, assertActive, recovery: item.recovery,
        read: (offset, length) => bytes.subarray(offset, offset + length) });
  }
}
