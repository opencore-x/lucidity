import { create } from 'zustand';
export const useComputerStore = create(() => ({
  account: 'archive-preview',
  status: 'open',
  online: true,
  fail: false,
  presence: {
    daemonConnected: true,
    computer: { id: 'preview', name: 'Preview' },
    runtime: { features: ['workspaces', 'worktree-delete'] },
  },
}));
export function useComputerAvailability() {
  const online = useComputerStore((s) => s.online);
  return { canSend: online, detail: online ? '' : 'Connect your computer to restore worktrees.' };
}
const restoredWorkers = new Set<string>();
const deletedWorkers = new Set<string>();
const titles = [
  'Fix chat command suggestions',
  'Restore keyboard focus after sending',
  'Keep bottom navigation in settings',
  'Retry interrupted worktree setup',
  'Improve attachment loading',
  'Sync task comments',
  'Refresh repository permissions',
  'Fix chat command suggestions',
];
let sampleCount = 60;
let restores = 0;
export function reset() {
  restoredWorkers.clear();
  deletedWorkers.clear();
  restores = 0;
}
const client = {
  availability: () => ({ canSend: useComputerStore.getState().online }),
  async workspaces(command: { action: string; workerId?: string; force?: boolean }) {
    if (!useComputerStore.getState().online) throw new Error('Computer offline');
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (command.action === 'restore') {
      restores++;
      if (useComputerStore.getState().fail) throw new Error('Could not restore files. Try again.');
      restoredWorkers.add(command.workerId ?? 'archived-one');
    }
    // The first sample still holds work, so deleting it asks a second time.
    const holdsWork =
      command.action === 'delete' && command.workerId === 'archived-one' && !command.force;
    if (command.action === 'delete' && !holdsWork) deletedWorkers.add(command.workerId!);
    return {
      ...(holdsWork ? { unmerged: { commits: 2, uncommitted: true } } : {}),
      workers: Array.from({ length: sampleCount }, (_, index) => ({
        workerId: index === 0 ? 'archived-one' : `archived-${index + 1}`,
        repoId: 'example',
        title: titles[index % titles.length],
        branch: `fix/${['chat-command-suggestions', 'keyboard-focus', 'settings-navigation', 'setup-retry', 'attachment-loading', 'comment-sync', 'repo-permissions', 'chat-command-suggestions'][index % titles.length]}-${index + 1}`,
        baseRef: 'origin/dev',
        state: restoredWorkers.has(index === 0 ? 'archived-one' : `archived-${index + 1}`)
          ? 'ready'
          : 'archived',
        updatedAt: new Date(Date.UTC(2026, 9, 25) - index * 3600000).toISOString(),
      })).filter((worker) => !deletedWorkers.has(worker.workerId)),
      settings: { copy: [], archiveOnMerge: false, deleteBranchOnArchive: false },
    };
  },
};
export const getSharedRoomClient = () => client;
export const restoreCount = () => restores;
export const useLocalSearchParams = () => ({ repoId: 'example' });
export const usePathname = () => '/code';
export const Stack = { Screen: () => null };
export const router = { push: () => {}, dismissTo: () => {} };
export const useFocusEffect = () => {};
export const useWorktreesState = () => ({ forgetWorker: () => {} });
export function setSampleCount(count: number) {
  sampleCount = count;
  reset();
}
export const useBarReserve = () => 64;
export const useChromeInsets = () => ({ bottom: 64, left: 0, safeAreaExtra: 0 });

export const useOrganizations = () => ({ data: [] });
export const useNavPrefsStore = create(() => ({ barSlots: ['dash', 'code', 'chat', 'search'] }));
