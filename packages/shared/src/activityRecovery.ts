import { z } from 'zod';

/** Safe diagnostics only. Provider text, prompts and generated output never cross this boundary. */
export const ActivityRecoverySchema = z.object({
  id: z.string(),
  problem: z.enum(['response_format', 'source_validation', 'provider_auth', 'provider_limit',
    'provider_unavailable', 'interrupted', 'history_changed', 'unknown']),
  phase: z.enum(['waiting', 'retrying', 'paused', 'needs_action']),
  attempts: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
  nextAttemptAt: z.iso.datetime().optional(),
  retryAfter: z.iso.datetime(),
});
export type ActivityRecovery = z.infer<typeof ActivityRecoverySchema>;

/** Shared desktop/mobile copy and read scheduling; polling never authorizes another inference. */
export function activityRecoveryView(state?: { status: string; overview?: unknown; recovery?: ActivityRecovery }, now = Date.now()): {
  notice?: string; canRetry: boolean; refreshAfter: number | false;
} {
  const recovery = state?.recovery;
  if (state?.status === 'ready' || state?.status === 'empty' || !state) return { canRetry: false, refreshAfter: false };
  if (!recovery) return state.status === 'error'
    ? { notice: 'The summary could not be updated. Its cause is unavailable.', canRetry: true, refreshAfter: false }
    : { canRetry: false, refreshAfter: 3000 };
  const kept = state.overview ? ' Your saved activity is unchanged.' : '';
  if (recovery.phase === 'waiting' || recovery.phase === 'retrying') {
    const notice = recovery.phase === 'retrying' ? 'Doctor is retrying the summary.'
      : recovery.problem === 'provider_unavailable' ? 'Doctor will retry after a provider connection problem.'
      : 'Doctor is recovering the summary from its last valid checkpoint.';
    return { notice: notice + kept, canRetry: false, refreshAfter: 3000 };
  }
  const notice = recovery.problem === 'provider_auth' ? 'Sign in to your AI provider on your computer, then try again.'
    : recovery.problem === 'provider_limit' ? 'Summary updates are paused because the AI provider’s usage limit was reached.'
    : recovery.problem === 'response_format' || recovery.problem === 'source_validation' ? 'Doctor could not validate the updated summary. Updates are paused.'
    : recovery.problem === 'provider_unavailable' ? 'The AI provider is still unavailable. Doctor has paused retries.'
    : recovery.problem === 'history_changed' ? 'The conversation changed during recovery. Doctor has paused the summary update.'
    : recovery.problem === 'interrupted' ? 'Summary recovery was interrupted. Doctor has paused retries.'
    : 'Doctor could not identify the summary problem. Updates are paused.';
  const wait = Math.max(0, Date.parse(recovery.retryAfter) - now);
  return { notice: notice + kept, canRetry: wait === 0, refreshAfter: wait || false };
}
