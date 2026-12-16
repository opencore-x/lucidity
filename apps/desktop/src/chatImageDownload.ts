export function isChatImage(mediaType: string): boolean {
  return /^image\/(jpeg|png|gif|webp|avif)$/.test(mediaType);
}

export class ChatImageConnectionError extends Error {
  constructor(cause?: unknown) {
    super('The connection to your computer was interrupted. Try again.', { cause });
  }
}

export type ChatImageDownload = { url: string } | { message: string; retryable: boolean };
