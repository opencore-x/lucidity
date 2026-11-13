import { FILE_MAX_BYTES, HarnessFileSchema, type HarnessFile } from '@lucidity/shared';
import type { ComposerImage } from './composerImages';

export interface ComposerFile extends HarnessFile { id: string; kind: 'file'; offset?: number }
export type ComposerAttachment = ComposerImage | ComposerFile;
export const isComposerDocument = (item: ComposerAttachment): item is ComposerFile => 'kind' in item && item.kind === 'file';
export const isComposerImage = (file: File) => ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type);

/** Transfer bytes, not a renderer-supplied filesystem path. */
export async function prepareComposerFile(file: File): Promise<ComposerFile> {
  if (!file.size) throw new Error(`${file.name} is empty.`);
  if (file.size > FILE_MAX_BYTES) throw new Error(`${file.name} is too large. Choose a file up to 10 MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  const parsed = HarnessFileSchema.safeParse({ name: file.name,
    mediaType: file.type || 'application/octet-stream', dataBase64: btoa(binary) });
  if (!parsed.success) throw new Error(`Could not attach ${file.name}. Use a filename under 180 characters without slashes or control characters.`);
  return { ...parsed.data, id: crypto.randomUUID(), kind: 'file' };
}
