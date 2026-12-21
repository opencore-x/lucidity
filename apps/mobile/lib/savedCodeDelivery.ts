import { CodeRequestSchema, codeReceiptDecision, type CodeRequest, type WorkspaceSnapshot } from '@lucidity/shared';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { OutboxRejected, type OutboxItem } from './outbox';

/** Freeze the request before the first socket write. A lost acknowledgement
 * can be resolved by a scoped receipt, or retried only after explicit absence. */
export async function recoverOrSendCode(item: OutboxItem, request: CodeRequest, revision: string, host: {
  assertCurrent(): void;
  save(request: CodeRequest): Promise<void>;
  receipt(request: CodeRequest): Promise<WorkspaceSnapshot['delivery']>;
  send(request: CodeRequest): void;
  recover(request: CodeRequest): void;
}) {
  host.assertCurrent();
  const review = 'The computer could not safely confirm this saved message. Review the conversation before retrying.';
  if (item.sent && !item.sent.wire) throw new OutboxRejected(review);
  const parsed = CodeRequestSchema.safeParse(item.sent?.wire ?? request);
  if (!parsed.success) throw new OutboxRejected('The saved message is invalid. Review the draft before sending again.');
  const wire = parsed.data;
  if (wire.id !== item.id || wire.repoId !== request.repoId || wire.workerId !== request.workerId ||
      (wire.mode === 'in-place') !== (request.mode === 'in-place')) throw new OutboxRejected(review);
  if (item.sent) {
    if (wire.expectedConversationRevision !== revision) throw new OutboxRejected(review);
    const receipt = await host.receipt(wire);
    host.assertCurrent();
    const digest = receipt?.state === 'accepted' ? bytesToHex(sha256(utf8ToBytes(JSON.stringify(wire)))) : undefined;
    const decision = codeReceiptDecision(receipt, wire.id, wire.expectedConversationRevision, digest);
    if (decision === 'accepted') { host.recover(wire); return; }
    if (decision !== 'resend') throw new OutboxRejected(review);
  }
  if ((wire.expectedConversationRevision ?? revision) !== revision)
    throw new OutboxRejected('This conversation changed. Your message is saved for review.');
  if (!item.sent?.wire) await host.save(wire);
  host.assertCurrent();
  host.send(wire);
}
