import type { ProviderErrorKind } from '@lucidity/shared';
import type { CodexErrorInfo } from './codexProtocol/v2/CodexErrorInfo.js';
import { kindForHttpStatus, ProviderError } from './providerError.js';

type ErrorBody = { message?: unknown; code?: unknown; status?: unknown; error?: { message?: unknown; code?: unknown } };

/** Codex forwards some upstream failures as the raw HTTP body. Find it after any prefix. */
function parseBody(message: string): { prefix: string; body: ErrorBody } | undefined {
  const start = message.indexOf('{');
  if (start < 0) return undefined;
  try {
    const body = JSON.parse(message.slice(start));
    return body && typeof body === 'object' ? { prefix: message.slice(0, start).trim().replace(/:$/, ''), body } : undefined;
  } catch {
    return undefined;
  }
}

/** The sentence inside a raw provider body, keeping a prefix such as "Error running remote compact task". */
export function codexErrorText(message: string): string {
  const parsed = parseBody(message);
  const inner = parsed?.body.error?.message ?? parsed?.body.message;
  if (typeof inner !== 'string' || !inner.trim()) return message;
  return `${parsed!.prefix ? `${parsed!.prefix}: ` : ''}${inner.trim()}`;
}

/** Codex calls a dropped answer "other". Only its transport wording means the network:
 * the same prefix also carries errors the server sent. */
const TRANSPORT_LOST = /^stream disconnected before completion: (?:Transport error|error sending request)\b/i;

export function codexErrorKind(info: CodexErrorInfo | null | undefined, message = ''): ProviderErrorKind | undefined {
  const body = parseBody(message)?.body;
  if ((info ?? 'other') === 'other' && TRANSPORT_LOST.test(message)) return 'connection';
  if ((body?.error?.code ?? body?.code) === 'model_not_found') return 'model_unavailable';
  if (typeof info === 'string') {
    switch (info) {
      case 'unauthorized': return 'sign_in';
      case 'usageLimitExceeded':
      case 'sessionBudgetExceeded': return 'usage_limit';
      case 'rateLimitExceeded':
      case 'serverOverloaded':
      case 'flexUnavailable':
      case 'internalServerError': return 'busy';
      case 'contextWindowExceeded': return 'context_full';
      default: return kindForHttpStatus(body?.status);
    }
  }
  if (info && typeof info === 'object') {
    if ('activeTurnNotSteerable' in info) return undefined;
    const [value] = Object.values(info) as Array<{ httpStatusCode?: number | null }>;
    return kindForHttpStatus(value?.httpStatusCode ?? body?.status) ?? 'connection';
  }
  return kindForHttpStatus(body?.status);
}

export function codexTurnError(error: { message?: string; codexErrorInfo?: CodexErrorInfo | null; additionalDetails?: string | null } | undefined, fallback: string, unanswered = false): ProviderError {
  const raw = error?.message || fallback;
  const detail = [raw, error?.additionalDetails].filter(Boolean).join('\n\n');
  const kind = codexErrorKind(error?.codexErrorInfo, raw);
  return new ProviderError(codexErrorText(raw), { kind, detail, provider: 'codex', unstarted: unanswered && kind === 'connection' });
}
