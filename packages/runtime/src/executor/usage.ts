import type { AiUsage, AiUsageWindow } from '@lucidity/shared';

/** Internal only. Never serialize a profile's identity check in a room message. */
export interface UsageOptions {
  accountId?: string;
  verifyCodex?: (workspaceId: unknown, email: unknown) => void;
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const percent = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const date = (value: unknown) => {
  const ms = typeof value === 'number' ? value * 1000 : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;
};
const label = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback;

function snapshot(provider: AiUsage['provider'], windows: AiUsageWindow[]): AiUsage {
  return { provider, status: windows.some(w => w.usedPercent !== null) ? 'available' : 'unavailable',
    sampledAt: new Date().toISOString(), windows: windows.slice(0, 32) };
}

export function codexUsage(value: unknown): AiUsage {
  const response = record(value);
  const buckets = Object.keys(record(response.rateLimitsByLimitId)).length
    ? Object.entries(record(response.rateLimitsByLimitId)) : [['codex', response.rateLimits]];
  const windows: AiUsageWindow[] = [];
  for (const [id, raw] of buckets) {
    const bucket = record(raw);
    for (const key of ['primary', 'secondary']) {
      if (!bucket[key]) continue;
      const window = record(bucket[key]);
      const minutes = typeof window.windowDurationMins === 'number' && Number.isInteger(window.windowDurationMins) && window.windowDurationMins > 0
        ? window.windowDurationMins : null;
      const period = minutes === 10080 ? 'Weekly' : minutes === 300 ? '5 hours' : minutes ? `${minutes} minutes` : 'Usage';
      windows.push({ id: `${id}:${key}`.slice(0, 160), label: `${id === 'codex' ? '' : `${label(bucket.limitName, String(id))} · `}${period}`.slice(0, 120),
        usedPercent: percent(window.usedPercent), windowMinutes: minutes, resetsAt: date(window.resetsAt) });
    }
  }
  return snapshot('codex', windows);
}

/** The pinned Claude SDK's usage control is experimental, so parse only known fields. */
export function claudeUsage(value: unknown): AiUsage {
  const response = record(value);
  if (response.rate_limits_available !== true) return snapshot('claude', []);
  const limits = record(response.rate_limits);
  const windows: AiUsageWindow[] = [];
  for (const [key, title] of Object.entries({ seven_day: 'Weekly', seven_day_opus: 'Opus · Weekly', seven_day_sonnet: 'Sonnet · Weekly', seven_day_oauth_apps: 'Connected apps · Weekly', five_hour: '5 hours' })) {
    if (!limits[key]) continue;
    const window = record(limits[key]);
    windows.push({ id: key, label: title, usedPercent: percent(window.utilization),
      windowMinutes: key === 'five_hour' ? 300 : 10080, resetsAt: date(window.resets_at) });
  }
  if (Array.isArray(limits.model_scoped)) for (const [index, raw] of limits.model_scoped.entries()) {
    const window = record(raw);
    const name = label(window.display_name, 'Model');
    if (windows.some(w => w.label === `${name} · Weekly`)) continue;
    windows.push({ id: `model:${index}`, label: `${name} · Weekly`, usedPercent: percent(window.utilization),
      windowMinutes: 10080, resetsAt: date(window.resets_at) });
  }
  return snapshot('claude', windows);
}
