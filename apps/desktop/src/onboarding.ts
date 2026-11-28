import type { ConnectionView } from './protocol.js';
export type ComputerChoice = 'local' | 'remote';
export function onboardingChoices(view: ConnectionView) {
  const computer = view.presence?.computer;
  const known = view.connected && computer !== undefined;
  const unpaired = known && computer === null;
  const pairedHere = known && onboardingComputer(view, 'local').local;
  return { unpaired, pairedHere, remoteAvailable: known && !!computer && !pairedHere,
    remoteDescription: !known ? 'Checking for paired computers…' : unpaired
      ? 'No computer is paired yet. Set up this computer, or set up another one first.'
      : pairedHere ? 'Your paired computer is this one.'
      : 'Connect to a paired computer. Your code and agents stay there.' };
}
export function onboardingComputer(view: ConnectionView, choice: ComputerChoice) {
  const computer = view.presence?.computer;
  const local = !!view.localComputerId && view.localComputerId === computer?.id;
  const matches = !!computer && (choice === 'local' ? local : !local);
  const online = matches && view.connected && !!view.presence?.daemonConnected;
  const ready = online && view.workReady !== false;
  return { local, matches, online, ready, name: computer?.name ?? view.presence?.machine ?? 'Your computer',
    writable: ready && view.presence?.readOnly === false };
}
export function needsOnboarding(accountId: string, storage: Pick<Storage, 'getItem'>) {
  try {
    return storage.getItem(`desktop-onboarding:${accountId}`) !== 'done'
      && !storage.getItem(`desktop-mode:${accountId}`) && !storage.getItem(`handle-offered:${accountId}`);
  } catch { return true; }
}
