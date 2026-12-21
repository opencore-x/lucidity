import type { WorkspaceSnapshot } from './workspaces.js';

type Receipt = NonNullable<WorkspaceSnapshot['delivery']>;

/** A retry requires an explicit missing receipt for the saved request and revision. */
export function codeReceiptDecision(receipt: Receipt | undefined, id: string, revision: string, digest?: string) {
  if (receipt?.requestId !== id || typeof receipt.revision !== 'string') return 'invalid';
  if (receipt.state === 'unavailable') return 'unavailable';
  if (receipt.state === 'missing') return receipt.revision === revision ? 'resend' : 'changed';
  if (receipt.state !== 'accepted') return 'invalid';
  if (digest !== undefined && receipt.requestDigest !== digest) return 'conflict';
  return receipt.revision === revision ? 'accepted' : 'accepted-previous-revision';
}

export function unconfirmedCodeError(code: string | undefined) {
  return code === 'unsent' || code === 'computer_offline' || code === 'computer_update_required' ||
    code === 'daemon_updating' || code === 'interaction_changed' ? 'waiting' : code === 'disk_full' ? 'storage-blocked' : 'failed';
}
