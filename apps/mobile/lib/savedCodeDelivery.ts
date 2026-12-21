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
  const wire = CodeRequestSchema.parse(item.sent?.wire ?? request);
  if (item.sent) {
    const receipt = await host.receipt(wire);
    host.assertCurrent();
    const digest = receipt?.state === 'accepted' ? bytesToHex(sha256(utf8ToBytes(JSON.stringify(wire)))) : undefined;
    const decision = codeReceiptDecision(receipt, wire.id, wire.expectedConversationRevision ?? revision, digest);
    if (decision === 'accepted') { host.recover(wire); return; }
    if (decision === 'invalid') throw new Error('The computer could not confirm this message yet.');
    if (decision !== 'resend')
      throw new OutboxRejected('The computer could not safely confirm this saved message. Review the conversation before retrying.');
  }
  if ((wire.expectedConversationRevision ?? revision) !== revision)
    throw new OutboxRejected('This conversation changed. Your message is saved for review.');
  if (!item.sent?.wire) await host.save(wire);
  host.assertCurrent();
  host.send(wire);
}
