type Status = {
  pending: number;
  recoveryCount: number;
  error?: unknown;
  status: {
    connected: boolean;
    connecting?: boolean;
    uploading?: boolean;
    downloading?: boolean;
    hasSynced?: boolean;
    uploadError?: unknown;
    downloadError?: unknown;
  };
};
export function taskSyncLabel(sync: Status) {
  if (sync.recoveryCount)
    return `${sync.recoveryCount} ${sync.recoveryCount === 1 ? 'change needs' : 'changes need'} attention`;
  if (sync.error || sync.status.uploadError || sync.status.downloadError)
    return 'Sync paused';
  if (sync.pending)
    return sync.status.connected
      ? 'Syncing saved changes…'
      : `${sync.pending} ${sync.pending === 1 ? 'change saved' : 'changes saved'} on this device`;
  if (!sync.status.hasSynced)
    return sync.status.connected || sync.status.connecting
      ? 'Downloading tasks…'
      : 'Connect to download tasks';
  if (!sync.status.connected) return 'Tasks saved on this device';
  if (sync.status.downloading || sync.status.uploading) return 'Syncing tasks…';
  return 'Up to date';
}

export function taskSyncNeedsSignIn(sync: Status) {
  return [sync.error, sync.status.uploadError, sync.status.downloadError].some(
    (error) => error && /\b401\b|session.*expired|token.*expired/i.test(String(error)),
  );
}
