import { uuidv7 } from 'uuidv7';
import { sql } from '@lucidity/db';
import type { AiUsage } from '@lucidity/shared';
import type { DecisionClient } from '@lucidity/decisions';
import { db } from './db.js';

export class FastAiLimitError extends Error {
  constructor(readonly code: string) {
    super(code === 'weekly_limit' ? 'Your Fast AI weekly limit is reached. It resets on Monday at 00:00 UTC.'
      : code === 'daily_limit' ? 'Fast AI has reached today’s service limit. It resets at midnight UTC.'
      : 'Fast AI is unavailable right now. Try again later.');
  }
  get status() { return this.code === 'weekly_limit' || this.code === 'daily_limit' ? 429 as const : 503 as const; }
}

/** Reserve before every attempt, including retries. Unknown billing is never free. */
export function meteredDecisionClient(base: DecisionClient, options: {
  userId: string; source: 'command' | 'capture' | 'day_plan' | 'repository_routing'; dailyLimit: number;
  attemptId?: string; onStart?: () => void;
}): DecisionClient {
  return {
    async evaluate(request) {
      if (request.signal?.aborted) return { ok: false, reason: 'cancelled', elapsedMs: 0 };
      const id = options.attemptId ?? uuidv7();
      const reservation = await db.execute(sql`select reserve_fast_ai(${options.userId}::uuid,
        ${id}::uuid, ${options.source}, ${options.dailyLimit}) as result`);
      const outcome = reservation.rows[0]?.result;
      if (outcome !== 'allowed') throw new FastAiLimitError(String(outcome));
      options.onStart?.();
      const result = await base.evaluate(request);
      // The Jev byte guard (128 KB) and fixed model keep calls below this $0.01
      // reservation at the published $0.04/M input rate. Record the Gateway's
      // actual cost, rounded up to a micro-dollar; pause if pricing exceeds it.
      const cost = result.ok && typeof result.costUsd === 'number' && Number.isFinite(result.costUsd) && result.costUsd >= 0
        ? Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(result.costUsd * 1_000_000))
        : !result.ok && ['authentication', 'billing', 'rate_limit', 'invalid_request'].includes(result.reason) ? 0 : null;
      await db.execute(sql`select settle_fast_ai(${id}::uuid, ${cost}::bigint)`);
      return result;
    },
  };
}

export async function fastAiUsage(userId: string): Promise<AiUsage> {
  return (await fastAiUsageState(userId)).usage;
}

/** Read the same policy used by admission; clients only receive the usage snapshot. */
export async function fastAiUsageState(userId: string): Promise<{ usage: AiUsage; canReserve: boolean }> {
  const result = await db.execute(sql`select now() as sampled_at, fast_ai_week_start() + interval '168 hours' as resets_at,
    weekly_limit_micros, reservation_micros,
    COALESCE((select sum(COALESCE(cost_micros, reserved_micros)) from fast_ai_usage
      where user_id = ${userId}::uuid and reserved_at >= fast_ai_week_start()), 0) as used
    from fast_ai_policy()`);
  const row = result.rows[0]!;
  const used = Number(row.used);
  const limit = Number(row.weekly_limit_micros);
  return {
    canReserve: used + Number(row.reservation_micros) <= limit,
    usage: { provider: 'fast-ai', status: 'available', sampledAt: new Date(String(row.sampled_at)).toISOString(),
      windows: [{ id: 'weekly', label: 'Weekly', usedPercent: used / limit * 100,
        windowMinutes: 10080, resetsAt: new Date(String(row.resets_at)).toISOString() }] },
  };
}
