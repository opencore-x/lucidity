import type { ConnectionView } from './protocol.js';
export type ComputerChoice = 'local' | 'remote';
export function onboardingChoice(view: ConnectionView): ComputerChoice | 'unpaired' | undefined {
  const computer = view.presence?.computer;
  if (!view.connected || computer === undefined) return;
  if (computer === null) return 'unpaired';
  return onboardingComputer(view, 'local').local ? 'local' : 'remote';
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
