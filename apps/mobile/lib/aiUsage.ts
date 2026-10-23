import type { AiUsage, AiUsageWindow } from '@lucidity/shared';

export type UsageSection = {
  provider: AiUsage['provider']; data?: AiUsage; loading: boolean; stale: boolean; notice?: string;
};
export type UsageRow = {
  id: string; title: string; period: string; percentage: string; progress: number | null; detail: string;
};
const names = { 'fast-ai': 'Fast AI', claude: 'Claude', codex: 'Codex' };
const localTime = (at: string) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** Never invent a weekly window, a reset, or zero usage from missing/expired data. */
export function usageRows(section: UsageSection, now = Date.now()): UsageRow[] {
  const { data, provider, stale, loading, notice } = section;
  const windows = data?.windows.length ? [...data.windows].sort((a, b) => Number(b.windowMinutes === 10080) - Number(a.windowMinutes === 10080)) : [null];
  return windows.map((window: AiUsageWindow | null) => {
    const expired = !!window?.resetsAt && Date.parse(window.resetsAt) <= now;
    const value = expired ? null : window?.usedPercent ?? null;
    const percent = value === null ? null : Math.min(100, Math.max(0, value));
    const percentage = percent === null ? '—' : percent > 0 && percent < 1 ? '<1% used' : `${Math.round(percent)}% used`;
    const reset = expired ? 'Waiting for the new period' : window?.resetsAt ? `Resets ${localTime(window.resetsAt)}` : 'Reset time unavailable';
    const updated = data ? `Updated ${localTime(data.sampledAt)}` : '';
    return {
      id: `${provider}:${window?.id ?? 'unavailable'}`, title: names[provider], period: window?.label ?? '',
      percentage, progress: percent === null ? null : percent / 100,
      detail: value === null ? loading ? 'Checking usage…' : notice ?? (expired ? reset : 'Usage unavailable')
        : stale ? `${notice ?? 'Saved reading'} · ${updated}` : reset,
    };
  });
}
