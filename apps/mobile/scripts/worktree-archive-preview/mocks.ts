import { create } from 'zustand';
export const useComputerStore = create(() => ({
  account: 'archive-preview',
  status: 'open',
  online: true,
  fail: false,
  presence: { daemonConnected: true, computer: { id: 'preview', name: 'Preview' } },
}));
export function useComputerAvailability() {
  const online = useComputerStore((s) => s.online);
  return { canSend: online, detail: online ? '' : 'Connect your computer to restore worktrees.' };
}
let archived = true;
let restores = 0;
export function reset() {
  archived = true;
  restores = 0;
}
const client = {
  availability: () => ({ canSend: useComputerStore.getState().online }),
  async workspaces(command: { action: string }) {
    if (!useComputerStore.getState().online) throw new Error('Computer offline');
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (command.action === 'restore') {
      restores++;
      if (useComputerStore.getState().fail) throw new Error('Could not restore files. Try again.');
      archived = false;
    }
    return {
      workers: [
        {
          workerId: 'archived-one',
          repoId: 'example',
          title: 'Fix chat command suggestions',
          branch: 'fix/chat-command-suggestions',
          state: archived ? 'archived' : 'ready',
        },
      ],
      settings: { copy: [], archiveOnMerge: false, deleteBranchOnArchive: false },
    };
  },
};
export const getSharedRoomClient = () => client;
export const restoreCount = () => restores;
export const useLocalSearchParams = () => ({ repoId: 'example' });
export const usePathname = () => '/code';
export const Stack = { Screen: () => null };
export const useBarReserve = () => 64;
export const useChromeInsets = () => ({ bottom: 64, left: 0, safeAreaExtra: 0 });

export const useOrganizations = () => ({ data: [] });
export const useNavPrefsStore = create(() => ({ barSlots: ['dash', 'code', 'chat', 'search'] }));
