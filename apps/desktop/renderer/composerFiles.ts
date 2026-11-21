import { FILE_MAX_BYTES, FILE_UPLOAD_MAX_BYTES, FILE_UPLOAD_CHUNK_BYTES, HarnessFileSchema, type HarnessFile } from '@lucidity/shared';
import type { ComposerImage } from './composerImages';
import type { DocumentStageCommand, UploadedDocument } from '../src/documentTypes';

export interface ComposerInlineFile extends HarnessFile { id: string; kind: 'file'; offset?: number }
export type ComposerUploadedFile = UploadedDocument & { id: string; kind: 'file'; offset?: number };
export type ComposerFile = ComposerInlineFile | ComposerUploadedFile;
export type ComposerAttachment = ComposerImage | ComposerFile;
export const isComposerDocument = (item: ComposerAttachment): item is ComposerFile => 'kind' in item && item.kind === 'file';
export const isUploadedDocument = (item: ComposerFile): item is ComposerUploadedFile => 'fileId' in item;
export const isInlineDocument = (item: ComposerFile): item is ComposerInlineFile => !isUploadedDocument(item);
export const isComposerImage = (file: File) => ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type);

/** Transfer bytes, not a renderer-supplied filesystem path. */
export async function prepareComposerFile(file: File, upload?: (file: File) => Promise<UploadedDocument>): Promise<ComposerFile> {
  if (!file.size) throw new Error(`${file.name} is empty.`);
  if (file.size > FILE_UPLOAD_MAX_BYTES) throw new Error(`${file.name} is too large. Choose a file up to 100 MB.`);
  const metadata = HarnessFileSchema.pick({ name: true, mediaType: true }).safeParse({ name: file.name, mediaType: file.type || 'application/octet-stream' });
  if (!metadata.success) throw new Error(`Could not attach ${file.name}. Use a filename under 180 characters without slashes or control characters.`);
  if (file.size > FILE_MAX_BYTES) {
    if (!upload) throw new Error('Connect to an updated computer to attach files over 10 MB.');
    return { ...await upload(file), id: crypto.randomUUID(), kind: 'file' };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  const parsed = HarnessFileSchema.safeParse({ name: file.name,
    mediaType: file.type || 'application/octet-stream', dataBase64: btoa(binary) });
  if (!parsed.success) throw new Error(`Could not attach ${file.name}. Use a filename under 180 characters without slashes or control characters.`);
  return { ...parsed.data, id: crypto.randomUUID(), kind: 'file' };
}

export async function uploadComposerFile(file: File, stage: (command: DocumentStageCommand) => Promise<{ fileId: string; document?: UploadedDocument }>): Promise<UploadedDocument> {
  const { fileId } = await stage({ action: 'start', name: file.name, mediaType: file.type || 'application/octet-stream', size: file.size });
  try {
    for (let offset = 0; offset < file.size; offset += FILE_UPLOAD_CHUNK_BYTES) {
      const bytes = new Uint8Array(await file.slice(offset, offset + FILE_UPLOAD_CHUNK_BYTES).arrayBuffer());
      let binary = '';
      for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
      await stage({ action: 'chunk', fileId, offset, base64: btoa(binary) });
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await stage({ action: 'finish', fileId });
        if (!result.document) throw new Error('The computer has not confirmed this file.');
        return result.document;
      } catch (error) {
        if (attempt >= 2 || !/timeout|timed out|connection|disconnect/i.test(error instanceof Error ? error.message : String(error))) throw error;
      }
    }
  } catch (error) {
    await stage({ action: 'cancel', fileId }).catch(() => {});
    throw error;
  }
}
