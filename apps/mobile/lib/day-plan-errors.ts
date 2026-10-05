import type { ComputerProvider } from '@lucidity/shared';

/** Keep actionable provider failures visible instead of treating them as API failures. */
export function friendlyPlanningError(message: string, hasDraft: boolean, reviewProvider?: ComputerProvider): string {
  const provider = reviewProvider ? (reviewProvider === 'claude' ? 'Claude' : 'Codex')
    : /codex/i.test(message) ? 'Codex' : /claude/i.test(message) ? 'Claude' : null;
  if (provider && /sign.in|log.?in|authentication|credential|oauth.*expired/i.test(message))
    return `${provider} needs sign-in on your computer. Sign in there, then tap Review again. Your words are saved.`;
  if (provider && /allowance|quota|usage limit/i.test(message))
    return `${provider} has reached its usage limit. Try again when it resets, or use another provider. Your words are saved.`;
  if (provider && /needs a check/i.test(message))
    return `${provider} isn’t ready yet. Tap Review to check again, or open Connection details. Your words are saved.`;
  if (/fetch|network|connection|load your plan/i.test(message)) return hasDraft
    ? 'Couldn’t reach your plan. Your draft is kept on this phone. Try again when you’re connected.'
    : 'Couldn’t refresh your plan. Showing your last saved version.';
  if (/403|authentication|credential|gateway/i.test(message))
    return 'Couldn’t access the planning service. Your words are saved. Check Connection details or choose tasks yourself.';
  return message;
}
