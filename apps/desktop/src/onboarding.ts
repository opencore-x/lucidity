import type { ConnectionView } from './protocol.js';
export type ComputerChoice = 'local' | 'remote';
export function onboardingChoices(view: ConnectionView) {
  const known = view.connected && view.presence?.computer !== undefined;
  const unpaired = known && view.presence?.computer === null;
  return { unpaired, remoteAvailable: known && !!view.presence?.computer,
    remoteDescription: !known ? 'Checking for paired computers…' : unpaired
      ? 'No computer is paired yet. Set up this computer, or set up another one first.'
      : 'Connect to a paired computer. Your code and agents stay there.' };
}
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
