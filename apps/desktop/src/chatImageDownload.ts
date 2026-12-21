export function isChatImage(mediaType: string): boolean {
  return /^image\/(jpeg|png|gif|webp|avif)$/.test(mediaType);
}

export class ChatImageConnectionError extends Error {
  constructor(cause?: unknown) {
    super('The connection to your computer was interrupted. Try again.', { cause });
  }
}

export type ChatImageDownload = { url: string } | { message: string; retryable: boolean };

/** File-system errors carry source and destination paths in their messages. */
export function attachmentFileError(error: unknown, fallback: string): Error {
  if (error instanceof Error && !('path' in error || 'dest' in error || 'syscall' in error) &&
      !/^E[A-Z0-9_]+:/.test(error.message)) return error;
  return new Error(fallback);
}
