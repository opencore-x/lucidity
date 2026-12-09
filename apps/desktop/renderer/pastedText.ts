import { FILE_MAX_BYTES } from '@lucidity/shared';
import type { ComposerFile, ComposerInlineFile } from './composerFiles';

export const INLINE_TEXT_LIMIT = 8000;
/** What a message says when its own text had to go as an attached file. */
export const LONG_MESSAGE = 'Please read my full message in the attached text file.';
export const isPastedTextName = (name: string) => /^Pasted text \(\d+ characters\)\.txt$/.test(name);

export function pastedTextFile(text: string): ComposerInlineFile {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > FILE_MAX_BYTES) throw new Error('Pasted text exceeds 10 MB. Attach a text file up to 100 MB.');
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return { id: crypto.randomUUID(), kind: 'file', name: `Pasted text (${text.length} characters).txt`,
    mediaType: 'text/plain', dataBase64: btoa(binary) };
}

export function readPastedText(file: ComposerFile): string | undefined {
  if (!('dataBase64' in file) || file.mediaType !== 'text/plain' || !isPastedTextName(file.name)) return;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(file.dataBase64), c => c.charCodeAt(0))); }
  catch { return; }
}
