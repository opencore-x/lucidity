import { PROVIDER_ERROR_DETAIL_MAX, type ProviderErrorKind } from '@lucidity/shared';

/** A failed provider turn with its meaning and, when different from the message, the original text. */
export class ProviderError extends Error {
  readonly kind?: ProviderErrorKind;
  readonly detail?: string;
  constructor(message: string, options: { kind?: ProviderErrorKind; detail?: string } = {}) {
    const detail = options.detail?.trim() && options.detail.trim() !== message.trim()
      ? options.detail.trim().slice(0, PROVIDER_ERROR_DETAIL_MAX)
      : undefined;
    super(message, detail ? { cause: new Error(detail) } : undefined);
    if (options.kind) this.kind = options.kind;
    if (detail) this.detail = detail;
  }
}

/** Fields for an error frame. Plain errors carry neither. */
export function providerErrorFields(error: unknown): { kind?: ProviderErrorKind; detail?: string } {
  if (!(error instanceof ProviderError)) return {};
  return { ...(error.kind ? { kind: error.kind } : {}), ...(error.detail ? { detail: error.detail } : {}) };
}

export function kindForHttpStatus(status: unknown): ProviderErrorKind | undefined {
  if (typeof status !== 'number') return undefined;
  if (status === 401 || status === 403) return 'sign_in';
  if (status === 429 || status >= 500) return 'busy';
  return undefined;
}
