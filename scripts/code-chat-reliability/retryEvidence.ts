import assert from 'node:assert/strict';
import { statusStage, type Mark } from './report.js';

export type ReceiptQuery = { requestId: string; repoId: string; workerId?: string };
export type RetryScope = Pick<ReceiptQuery, 'repoId' | 'workerId'> & { id: string; expectedConversationRevision?: string };
export type DeliveryReceipt = { requestId?: unknown; state?: unknown; revision?: unknown };

export function scopedStatusStage(saved: RetryScope | undefined, query: ReceiptQuery, receipt?: DeliveryReceipt) {
  if (!saved || query.requestId !== saved.id || query.repoId !== saved.repoId || query.workerId !== saved.workerId)
    return 'statusUnknown';
  if (receipt?.state === 'missing' &&
      (typeof receipt.revision !== 'string' || receipt.revision !== saved.expectedConversationRevision))
    return 'statusUnknown';
  return statusStage(saved.id, receipt);
}

export function assertRetryEvidence(marks: readonly Mark[], id: string, before = marks.length) {
  const beforeRetry = marks.slice(0, before).filter(mark => mark.id === id);
  const fault = beforeRetry.findLastIndex(mark => mark.stage === 'dropped' || mark.stage === 'beforeCommitPaused');
  const previousAttempt = beforeRetry.findLastIndex(mark => mark.stage === 'attempt');
  assert.ok(fault >= 0 && beforeRetry.slice(Math.max(fault, previousAttempt) + 1).some(mark => mark.stage === 'statusMissing'),
    `Retry for ${id} requires a matching explicit missing receipt after the fault and before the send`);
}

/** The workbench catches send failures. Preserve a fixture failure for the driver. */
export class FixtureSendChecks {
  private failure?: Error;

  run<T>(check: () => T): T {
    try { return check(); }
    catch (error) {
      this.failure ??= error instanceof Error ? error : new Error(String(error));
      throw this.failure;
    }
  }

  check() {
    if (this.failure) throw this.failure;
  }
}
