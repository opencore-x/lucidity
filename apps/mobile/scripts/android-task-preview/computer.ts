import { create } from 'zustand';

// No room, model, filesystem, or worker calls leave this fixture.
export const useFixtureComputer = create(() => ({ offline: false, prompt: '', worker: '', creates: 0 }));
const repos = [{ id: 'lucidity' }, { id: 'another-repository' }];
const lucid = {
  repos,
  refreshRepos: () => {},
  providerOf: () => undefined,
  ask: (prompt: string) => {
    useFixtureComputer.setState({ prompt, worker: '' });
    return 'preview-chat-request';
  },
};
export const useLucid = () => lucid;
const worktrees = {
  hydrated: true,
  createWorker: async () => {
    const creates = useFixtureComputer.getState().creates + 1;
    useFixtureComputer.setState({ creates, worker: `preview-worker-${creates}` });
    return `preview-worker-${creates}`;
  },
  sendToWorker: (_repo: string, worker: string, prompt: string) => {
    useFixtureComputer.setState({ worker, prompt });
    return 'preview-code-request';
  },
};
export const useWorktreesState = () => worktrees;
export function useComputerAvailability() {
  const offline = useFixtureComputer((state) => state.offline);
  return { canSend: !offline, title: 'Computer offline', detail: 'Reconnect your computer to start this task.' };
}
export const useComputerStore = {
  getState: () => ({ account: 'task-preview', presence: { computer: { id: 'preview-computer' } } }),
};
export const useComputerDraftStore = { getState: () => ({ put: () => {} }) };
