import type { ComputerUpdateSnapshot } from './computer-update-client';

export function computerUpdateNotice(snapshot: ComputerUpdateSnapshot, machine: string | null): { label: string; busy: boolean } | null {
  const name = machine?.trim() || 'your computer';
  const active = ['downloading', 'waiting_for_work', 'restarting', 'verifying'];
  if (snapshot.connection !== 'online' || !snapshot.remote?.connected) {
    return snapshot.lastStatus && active.includes(snapshot.lastStatus.phase)
      ? { label: 'Reconnecting to computer updates…', busy: true } : null;
  }
  const { status, device } = snapshot.remote;
  if (device?.state === 'update_app') return { label: 'Update Lucidity on this device to use your computer', busy: false };
  if (!status) return null;
  if (status.phase === 'blocked' && status.problem === 'network' && !status.required && !status.targetVersion
    && (!device || device.state === 'ready')) return null;
  switch (status.phase) {
    case 'downloading': return { label: `Downloading update for ${name}…`, busy: true };
    case 'waiting_for_work': return { label: 'Finishing active work before updating…', busy: true };
    case 'restarting': return { label: `Updating ${name}…`, busy: true };
    case 'verifying': return { label: `Reconnecting to ${name}…`, busy: true };
    case 'rolled_back': return { label: 'Update failed. Previous version restored.', busy: false };
    case 'blocked': return { label: status.problem === 'manual_recovery' ? 'Computer update needs attention on your computer'
      : status.problem === 'network' ? 'Computer update paused. Retrying…' : 'Computer update needs attention', busy: false };
    case 'checking': return status.required ? { label: 'Checking computer update…', busy: true } : null;
    case 'current': return device?.state === 'unknown_release' ? { label: 'Checking computer compatibility…', busy: true } : null;
  }
}
