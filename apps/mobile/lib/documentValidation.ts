import { FILE_MAX_BYTES } from '@lucidity/shared';

export function validateDocumentInfo(info: { exists: boolean; isDirectory?: boolean; size?: number }, maxBytes = FILE_MAX_BYTES) {
  if (!info.exists || info.isDirectory || info.size === undefined || !Number.isFinite(info.size))
    throw new Error('This file is unavailable. Download it in Files, then attach it again.');
  if (info.size <= 0) throw new Error('This file is empty. Choose a nonempty file.');
  if (info.size > maxBytes)
    throw new Error(`This file is too large. Choose a file up to ${maxBytes / (1024 * 1024)} MB.`);
}
