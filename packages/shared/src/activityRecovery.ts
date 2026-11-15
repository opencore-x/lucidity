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
  const failed = state.overview ? 'Couldn’t update the summary.' : 'Couldn’t create the summary.';
  const kept = state.overview ? ' Showing the last saved version.' : '';
  if (!recovery) return state.status === 'error'
    ? { notice: failed + kept, canRetry: true, refreshAfter: false }
    : { canRetry: false, refreshAfter: 3000 };
  if (recovery.phase === 'waiting' || recovery.phase === 'retrying') {
    const notice = recovery.phase === 'retrying' ? 'Automatically retrying the summary.'
      : recovery.problem === 'provider_unavailable' ? 'The summary will retry after a provider connection problem.'
      : 'The summary will retry shortly.';
    return { notice: notice + kept, canRetry: false, refreshAfter: 3000 };
  }
  const notice = recovery.problem === 'provider_auth' ? 'Sign in to your AI provider on your computer, then try again.'
    : recovery.problem === 'provider_limit' ? 'Summary updates are paused because the AI provider’s usage limit was reached.'
    : recovery.problem === 'response_format' || recovery.problem === 'source_validation' ? 'The new summary could not be validated. Updates are paused.'
    : recovery.problem === 'provider_unavailable' ? 'The AI provider is still unavailable. Summary retries are paused.'
    : recovery.problem === 'history_changed' ? 'The conversation changed during recovery. Summary updates are paused.'
    : recovery.problem === 'interrupted' ? 'Summary recovery was interrupted. Retries are paused.'
    : failed;
  const wait = Math.max(0, Date.parse(recovery.retryAfter) - now);
  return { notice: notice + kept, canRetry: wait === 0, refreshAfter: wait || false };
}
