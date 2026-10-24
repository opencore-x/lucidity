import test from 'node:test';
import assert from 'node:assert/strict';
import { AiUsageSchema } from '@lucidity/shared';
import { claudeUsage, codexUsage } from './usage.js';

test('Codex preserves separate buckets and uses the provider window, not its position', () => {
  const result = codexUsage({ rateLimitsByLimitId: {
    codex: { primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1800000000 }, secondary: null },
    review: { limitName: 'Review', secondary: { usedPercent: 100, windowDurationMins: 300 } },
  } });
  assert.equal(result.status, 'available');
  assert.deepEqual(result.windows.map(w => [w.label, w.usedPercent]), [['Weekly', 0], ['Review · 5 hours', 100]]);
  assert.equal(result.windows[0]?.resetsAt, new Date(1800000000000).toISOString());
  assert.equal(result.windows[1]?.resetsAt, null);
  assert.ok(AiUsageSchema.safeParse(result).success);
});

test('missing or malformed provider limits are never interpreted as zero usage', () => {
  for (const input of [null, {}, { rateLimits: { primary: { usedPercent: NaN, resetsAt: Infinity } } }]) {
    const result = codexUsage(input);
    assert.equal(result.status, 'unavailable');
    assert.ok(AiUsageSchema.safeParse(result).success);
  }
  assert.equal(claudeUsage({ rate_limits_available: false, rate_limits: { seven_day: { utilization: 0 } } }).windows.length, 0);
  assert.equal(claudeUsage({ rate_limits_available: true, rate_limits: { seven_day: { utilization: null } } }).status, 'unavailable');
});

test('Claude exposes weekly model windows without duplicating named buckets or leaking session costs', () => {
  const result = claudeUsage({ rate_limits_available: true, session: { total_cost_usd: 123 }, rate_limits: {
    seven_day: { utilization: 45, resets_at: '2026-11-01T00:00:00Z' },
    seven_day_opus: { utilization: 70 },
    model_scoped: [{ display_name: 'Opus', utilization: 70 }, { display_name: 'Other', utilization: 5 }],
  } });
  assert.deepEqual(result.windows.map(w => w.label), ['Weekly', 'Opus · Weekly', 'Other · Weekly']);
  assert.ok(result.windows.every(w => w.windowMinutes === 10080));
  assert.equal('session' in result, false);
  assert.ok(AiUsageSchema.safeParse(result).success);
});
