import type { ImagePreview } from '@lucidity/shared';
import type { Changes, FileIndex, FileContent } from '../src/protocol';
import { ReadCache } from '../src/readCache';

export const fileIndexes = new ReadCache<FileIndex>(20);
export const gitStatuses = new ReadCache<Changes>(20);
export const fileReads = new ReadCache<FileContent>(20, 8 * 1024 * 1024, file => file.text.length * 2);
export const imagePreviews = new ReadCache<ImagePreview>(20, 32 * 1024 * 1024, image => image.dataUrl.length * 2);
export const imageKey = (workspaceId: string, path: string) => JSON.stringify([workspaceId, path]);
export function clearFileResources() { fileIndexes.clear(); gitStatuses.clear(); fileReads.clear(); imagePreviews.clear(); }
