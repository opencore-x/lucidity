import { create } from 'zustand';
import { computerAvailability, type ComputerPresence, type AiUsage } from '@lucidity/shared';
export const useFixture = create(() => ({ account: 'preview', mode: 'live' }));
export const useAuth = () => ({ userId: useFixture(s => s.account) });
const now = new Date().toISOString();
export const presence: ComputerPresence = { type: 'presence', daemonConnected: true,
  computer: { id: 'preview-computer', name: 'Preview Mac', pairedAt: now, lastSeenAt: now },
  runtime: { protocol: 1, features: ['usage'], permissions: [], defaults: { chat: 'claude', code: 'codex' },
    providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } } };
export const useComputerStore = create(() => ({ account: 'preview', presence, status: 'open' }));
export const useComputerAvailability = (feature: string) => {
  const state = useComputerStore();
  return computerAvailability(state.presence, state.status === 'open' ? 'online' : 'offline', feature);
};
async function reading(provider: AiUsage['provider']): Promise<AiUsage> {
  const { mode } = useFixture.getState();
  const delays = { 'fast-ai': 250, claude: 2500, codex: mode === 'slow-provider' ? 10000 : 4500 };
  await new Promise(resolve => setTimeout(resolve,
    mode === 'staggered' || mode === 'slow-provider' || mode === 'failed-provider' ? delays[provider]
      : mode === 'loading' ? 10000 : 1800));
  if (mode === 'failed-provider' && provider === 'codex') throw new Error('Fixture provider unavailable');
  if (mode === 'unavailable' || mode === 'offline') throw new Error('Fixture unavailable');
  const window = (id: string, label: string, usedPercent: number, windowMinutes: number) => ({ id, label, usedPercent, windowMinutes, resetsAt: new Date(Date.now() + windowMinutes * 60000).toISOString() });
  return { provider, status: 'available', sampledAt: new Date().toISOString(), windows: [
    window('weekly', 'Weekly', provider === 'fast-ai' ? 12 : provider === 'claude' ? 44 : 67, 10080),
    ...(mode === 'extra' && provider !== 'fast-ai' ? [window('session', '5 hours', 23, 300)] : []),
    ...(mode === 'extra' && provider === 'claude' ? [window('sonnet', 'Sonnet · Weekly', 100, 10080)] : []),
  ] };
}
export const apiClient = () => reading('fast-ai');
export const getSharedRoomClient = () => ({ readUsage: reading });
