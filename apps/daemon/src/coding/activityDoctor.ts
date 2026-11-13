import { randomUUID } from 'node:crypto';
import { providerFailure } from '@lucidity/runtime';
import type { ActivityRecovery } from '@lucidity/shared';

/** Activity repair is a local, tool-free retry policy; it never requests a shell-capability update. */
export class ActivityFailure extends Error {
  constructor(readonly problem: ActivityRecovery['problem']) { super(problem); }
}

export function activityProblem(error: unknown): ActivityRecovery['problem'] {
  if (error instanceof ActivityFailure) return error.problem;
  // Unknown programming/storage errors must not be blamed on the provider or retried blindly.
  return 'unknown';
}

export function providerProblem(error: unknown): ActivityFailure {
  const failure = providerFailure(error);
  if (failure?.problem === 'login') return new ActivityFailure('provider_auth');
  if (failure?.problem === 'allowance') return new ActivityFailure('provider_limit');
  const message = error instanceof Error ? error.message : String(error);
  return new ActivityFailure(/timeout|timed out|network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|\b50[234]\b|service unavailable|overloaded/i.test(message)
    ? 'provider_unavailable' : 'unknown');
}

export function activityRepair(problem: ActivityRecovery['problem'], attempts: number, now: number, id: string = randomUUID()): ActivityRecovery {
  const automatic = ['response_format', 'source_validation', 'provider_unavailable', 'interrupted'].includes(problem) && attempts < 3;
  return { id, problem, attempts, updatedAt: new Date(now).toISOString(),
    phase: automatic ? 'waiting' : problem === 'provider_auth' ? 'needs_action' : 'paused',
    ...(automatic ? { nextAttemptAt: new Date(now + (attempts < 2 ? 15_000 : 60_000)).toISOString() } : {}),
    retryAfter: new Date(now + 60_000).toISOString() };
}

export function activityRepairHint(problem?: ActivityRecovery['problem']): string {
  if (problem === 'response_format') return '\nThe previous attempt failed JSON/schema validation. Return only the schema-conforming JSON object. Keep unchanged topics omitted.';
  if (problem === 'source_validation') return '\nThe previous attempt failed source/identity validation. Use only supplied source tokens and existing topic IDs. Decisions require user sources; completion requires valid confirmation. Do not invent evidence.';
  return '';
}
