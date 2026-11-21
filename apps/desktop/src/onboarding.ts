import type { ConnectionView } from './protocol.js';
export type ComputerChoice = 'local' | 'remote';
export function onboardingComputer(view: ConnectionView, choice: ComputerChoice) {
  const computer = view.presence?.computer;
  const local = !!view.localComputerId && view.localComputerId === computer?.id;
  const matches = !!computer && (choice === 'local' ? local : !local);
  return { local, matches, name: computer?.name ?? view.presence?.machine ?? 'Your computer',
    ready: matches && view.connected && !!view.presence?.daemonConnected && view.workReady !== false,
    writable: matches && view.connected && !!view.presence?.daemonConnected && view.workReady !== false && view.presence?.readOnly === false };
}
export function needsOnboarding(accountId: string, storage: Pick<Storage, 'getItem'>) {
  try {
    return storage.getItem(`desktop-onboarding:${accountId}`) !== 'done'
      && !storage.getItem(`desktop-mode:${accountId}`) && !storage.getItem(`handle-offered:${accountId}`);
  } catch { return true; }
}
