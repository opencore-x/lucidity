import { CodeRequestSchema, codeReceiptDecision, deliverFrozenCode, freezeCodeSend, type CodeRequest,
  type FrozenCodeSend, type WorkspaceSnapshot } from '@lucidity/shared';
import { isVerifiedWorktreeText, restoreFrozenCodeSend, verifiedCodeRoutes, type VerifiedCodeWriteProvider } from '@lucidity/shared/client-code-writes';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { OutboxRejected, type OutboxItem } from './outbox';
import type { LucidRoomClient } from './roomClient';

const digest = (body: string) => bytesToHex(sha256(utf8ToBytes(body)));
const verifiedWriters = new WeakMap<LucidRoomClient, { provider: VerifiedCodeWriteProvider }>();

/** Only the authenticated write transport installs this provider. Its lifetime
 * follows the specific room client, independent of read routing. */
export function bindVerifiedCodeWrites(client: LucidRoomClient, provider: VerifiedCodeWriteProvider) {
  const binding = { provider };
  verifiedWriters.set(client, binding);
  return () => { if (verifiedWriters.get(client) === binding) verifiedWriters.delete(client); };
}

export const verifiedCodeWritesFor = (client: LucidRoomClient) => verifiedWriters.get(client)?.provider;

/** Freeze the request before the first socket write. A lost acknowledgement
 * can be resolved by a scoped receipt, or retried only after explicit absence. */
export async function recoverOrSendCode(item: OutboxItem, request: CodeRequest, revision: string, host: {
  assertCurrent(): void;
  save(request: CodeRequest, frozen?: FrozenCodeSend): Promise<void>;
  receipt(request: CodeRequest): Promise<WorkspaceSnapshot['delivery']>;
  send(request: CodeRequest): void;
  recover(request: CodeRequest): void;
  verified?: {
    provider(): VerifiedCodeWriteProvider | undefined;
    target(): { accountId: string; computerId: string; protocol: number } | undefined;
  };
}) {
  host.assertCurrent();
  const review = 'The computer could not safely confirm this saved message. Review the conversation before retrying.';
  if (item.sent && !item.sent.wire) throw new OutboxRejected(review);
  const parsed = CodeRequestSchema.safeParse(item.sent?.wire ?? request);
  if (!parsed.success) throw new OutboxRejected('The saved message is invalid. Review the draft before sending again.');
  const wire = parsed.data;
  if (wire.id !== item.id || wire.repoId !== request.repoId || wire.workerId !== request.workerId ||
      (wire.mode === 'in-place') !== (request.mode === 'in-place')) throw new OutboxRejected(review);
  const verified = host.verified;
  const provider = verified?.provider();
  if (item.sent?.frozen !== undefined || (!item.sent && provider && isVerifiedWorktreeText(wire))) {
    if (!verified || !provider || wire.expectedConversationRevision !== revision) throw new OutboxRejected(review);
    const scope = () => {
      host.assertCurrent();
      if (verified.provider() !== provider) return;
      const target = verified.target(), identity = provider.scope();
      if (target && identity && identity.accountId === target.accountId && identity.computerId === target.computerId &&
          identity.computerId === item.computerId && identity.protocol === target.protocol) return identity;
    };
    const identity = scope();
    if (!identity) throw new OutboxRejected(review);
    const frozen = item.sent
      ? restoreFrozenCodeSend(item.sent.frozen, wire, digest)
      : freezeCodeSend(identity, wire, digest);
    const currentWire = CodeRequestSchema.safeParse(request);
    if (!frozen || !currentWire.success || frozen.body !== JSON.stringify(currentWire.data)) throw new OutboxRejected(review);
    const result = await deliverFrozenCode(frozen, {
      recovering: !!item.sent,
      current: () => {
        const identity = scope();
        return identity && { scope: identity, repoId: wire.repoId, workerId: frozen.workerId, revision };
      },
      routes: verifiedCodeRoutes(provider),
      save: async input => host.save(wire, input),
    });
    if (result.state === 'denied' || result.state === 'review') throw new OutboxRejected(result.reason);
    host.assertCurrent();
    if (result.state === 'receipt') host.recover(wire);
    else throw new Error('The verified route is unavailable. Your message is saved.');
    return;
  }
  if (item.sent) {
    if (wire.expectedConversationRevision !== revision) throw new OutboxRejected(review);
    const receipt = await host.receipt(wire);
    host.assertCurrent();
    const requestDigest = receipt?.state === 'accepted' ? digest(JSON.stringify(wire)) : undefined;
    const decision = codeReceiptDecision(receipt, wire.id, wire.expectedConversationRevision, requestDigest);
    if (decision === 'accepted') { host.recover(wire); return; }
    if (decision !== 'resend') throw new OutboxRejected(review);
  }
  if ((wire.expectedConversationRevision ?? revision) !== revision)
    throw new OutboxRejected('This conversation changed. Your message is saved for review.');
  if (!item.sent?.wire) await host.save(wire);
  host.assertCurrent();
  host.send(wire);
}
