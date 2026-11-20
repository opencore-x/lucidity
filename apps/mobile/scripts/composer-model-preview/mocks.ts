import { create } from 'zustand';
import type { WorkspaceCommand, WorkspaceModelPreferences, AgentModelOption, DaemonConfigPatch, DaemonConfigView, DeviceActivity } from '@lucidity/shared';

export const catalogs: Record<'codex' | 'claude', AgentModelOption[]> = {
  codex: [
    {
      id: 'gpt-5.4',
      label: 'GPT-5.4',
      isDefault: true,
      efforts: ['low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'medium',
    },
  ],
  claude: [
    {
      id: 'default',
      label: 'Default (recommended)',
      resolvedId: 'claude-opus-4-6',
      isDefault: true,
      efforts: ['low', 'medium', 'high'],
    },
    {
      id: 'opus',
      label: 'Opus 4.6',
      resolvedId: 'claude-opus-4-6',
      efforts: ['low', 'medium', 'high'],
    },
    {
      id: 'sonnet',
      label: 'Sonnet 4.6',
      resolvedId: 'claude-sonnet-4-6',
      efforts: ['low', 'medium', 'high'],
    },
  ],
};
export const config: DaemonConfigView = {
  chatProvider: 'claude',
  codeProvider: 'codex',
  chatModel: 'default',
  codeModel: 'default',
  chatEffort: 'auto',
  codeEffort: 'auto',
  reflect: false,
  allowInPlace: true,
  briefingTime: '08:00',
  weeklyReview: false,
  weeklyReviewDay: 0,
  weeklyReviewTime: '18:00',
  delivery: 'stdout',
  machineName: 'Preview computer',
  timezone: 'UTC',
  capabilities: { tasks: false, memory: false, connected: false },
  agentMode: 'off',
  apiUrl: 'https://example.invalid',
  chatPort: 4849,
  shellCwd: '/tmp',
  vaultPath: '/tmp',
  notesPath: null,
  workspaceRoot: null,
  repos: [],
  repoRoots: [],
  hasOauthToken: false,
};
export const useComputerStore = create(() => ({
  account: 'preview-account',
  online: true,
  presence: { computer: { id: 'preview-computer', name: 'Preview computer' } },
}));
export function useComputerAvailability() {
  const online = useComputerStore((s) => s.online);
  return {
    canSend: online,
    state: online ? 'ready' : 'offline',
    title: online ? 'Connected' : 'Computer offline',
    detail: '',
  };
}
const workspaceModels = new Map<string, WorkspaceModelPreferences>();
export const getSharedRoomClient = () => ({
  activity(_state: DeviceActivity) {
    // Production composers announce typing; previews keep that activity local.
  },
  async workspaces(command: WorkspaceCommand) {
    const { account, presence } = useComputerStore.getState();
    const key = JSON.stringify([account, presence.computer.id, command.repoId, command.workerId ?? 'main', command.provider]);
    await new Promise(resolve => setTimeout(resolve, 200));
    if (command.action === 'save-model-settings' && command.modelPreferences) workspaceModels.set(key, command.modelPreferences);
    return { workers: [], modelPreferences: workspaceModels.get(key) ?? null };
  },
  async listModels(provider: 'codex' | 'claude') {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return catalogs[provider];
  },
  async listCommands() {
    return [];
  },
  setConfig(patch: DaemonConfigPatch, _restart: boolean, done: (value: DaemonConfigView) => void) {
    Object.assign(config, patch);
    done({ ...config });
  },
});
export const useRouter = () => ({ push() {} });
export const MAX_IMAGES = 6;
export const hasClipboardImage = async () => false;
export const watchClipboardImage = () => () => {};
export const pickFromLibrary = async () => [];
export const takePhoto = async () => [];
export const pasteImageFromClipboard = async () => [];
