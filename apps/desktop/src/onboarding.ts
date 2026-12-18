import type { ComputerSetupInfo, ConnectionView } from './protocol.js';

export const pairingKey = (accountId: string) => `desktop-computer-pairing:${accountId}`;

export function readPairing(accountId: string, storage: Pick<Storage, 'getItem'>): string | undefined {
  try { return storage.getItem(pairingKey(accountId)) || undefined; }
  catch { return undefined; }
}

export function verifiedLocalComputer(view: ConnectionView, setup?: ComputerSetupInfo) {
  const id = view.presence?.computer?.id;
  return !!id && setup?.computerId === id && setup.verifiedLocal === true;
}

function connectedComputer(view: ConnectionView): string | undefined {
  return view.connected && view.presence?.daemonConnected && view.workReady !== false
    ? view.presence.computer?.id : undefined;
}

export function readyComputer(view: ConnectionView): string | undefined {
  // Only an already acknowledged desktop may open before runtime registration.
  return view.presence?.runtime && !view.signInRequired ? connectedComputer(view) : undefined;
}

export function keepsDesktopOpen(view: ConnectionView, confirmedId?: string) {
  const current = view.presence?.computer;
  return !!confirmedId && (!view.connected || current === undefined || current?.id === confirmedId);
}

export function migrateDesktopPairing(view: ConnectionView, accountId: string, storage: Pick<Storage, 'getItem'>) {
  const id = connectedComputer(view);
  if (!id) return;
  try {
    if (storage.getItem(pairingKey(accountId)) !== null) return;
    if (storage.getItem(`desktop-onboarding:${accountId}`) === 'done' ||
        storage.getItem(`desktop-mode:${accountId}`) || storage.getItem(`handle-offered:${accountId}`)) return id;
  } catch { /* setup can continue without browser storage */ }
}

export function canChangePairing(view: ConnectionView, info: ComputerSetupInfo | undefined, expected: string) {
  return view.connected && view.presence?.computer?.id === expected && info?.computerId === expected &&
    (info.status === 'idle' || info.status === 'failed' || info.status === 'connected' || info.status === 'changed');
}

export function computerPlatform(platform: string) {
  const names: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
  return names[platform] ?? platform;
}

export function sameComputerName(local: string, paired: string) {
  return local.trim().length > 0 && local.trim().toLowerCase() === paired.trim().toLowerCase();
}
