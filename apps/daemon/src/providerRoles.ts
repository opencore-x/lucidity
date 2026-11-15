import type { ProviderRole } from '@lucidity/shared';
import type { ProviderMove } from '@lucidity/runtime';
import type { DaemonConfig } from './config.js';

export type MovedJobs = Map<string, ProviderMove & { at: string }>;

/** Keyed by the job names that `ProviderFallback` reports. */
const BACKGROUND_JOBS = [
  ['briefing', 'Daily briefing'],
  ['weekly-review', 'Weekly review'],
  ['extraction', 'Journal'],
  ['voice-review', 'Voice review'],
  ['fastmode-review', 'Fast AI review'],
  ['goals', 'Goals'],
] as const;

/** What the computer uses AI for right now. This mirrors the executors wired in `index.ts`. */
export function providerRoles(
  config: Pick<DaemonConfig, 'chatProvider' | 'codeProvider'>,
  moved: MovedJobs,
): ProviderRole[] {
  const code = config.codeProvider ?? 'claude';
  return [
    { id: 'chat', label: 'Chat', provider: config.chatProvider ?? 'claude' },
    { id: 'coding', label: 'Coding', provider: code },
    { id: 'day-plan', label: 'Day planning', provider: code },
    ...BACKGROUND_JOBS.map(([id, label]) => {
      const move = moved.get(id);
      return move
        ? { id, label, provider: move.to, fallback: { from: move.from, reason: move.reason, at: move.at } }
        : { id, label, provider: code };
    }),
    { id: 'automations', label: 'Automations', provider: null },
  ];
}
