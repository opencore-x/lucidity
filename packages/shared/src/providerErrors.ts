import type { ComputerProvider } from './computer.js';

/**
 * What a failed provider turn means for the person, read from the provider's structured error
 * type rather than its wording. Anything else has no kind and shows the provider's own sentence.
 */
export const PROVIDER_ERROR_KINDS = [
  'sign_in',
  'usage_limit',
  'busy',
  'model_unavailable',
  'context_full',
  'connection',
] as const;
export type ProviderErrorKind = (typeof PROVIDER_ERROR_KINDS)[number];

/** Longest raw provider error kept for the Details disclosure. */
export const PROVIDER_ERROR_DETAIL_MAX = 8_000;

export function providerErrorHint(kind: ProviderErrorKind, provider?: ComputerProvider): string {
  const name = provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : 'The agent';
  switch (kind) {
    case 'sign_in':
      return `Sign in to ${name} on your computer, then send again.`;
    case 'usage_limit':
      return `${name} has reached its usage limit. Try again after it resets, or switch provider.`;
    case 'busy':
      return `${name} is busy right now. Try again in a minute.`;
    case 'model_unavailable':
      return 'Choose another model in this conversation’s settings.';
    case 'context_full':
      return 'This conversation is too long for the model. Compact it or start a new conversation.';
    case 'connection':
      return `Couldn’t reach ${name}. Check the computer’s internet connection, then try again.`;
  }
}
