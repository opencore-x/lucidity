import { z } from 'zod';
import type { CodeReadScope } from './codeReadRoutes.js';
import type { CodeRequest } from './types.js';
import { freezeCodeSend, type CodeSendReply, type CodeSendRoute, type FrozenCodeSend } from './verifiedCodeDelivery.js';

export const FrozenCodeSendSchema = z.strictObject({
  scope: z.strictObject({
    accountId: z.string().min(1), computerId: z.string().min(1),
    deviceId: z.string().min(1), protocol: z.number().int().positive(),
  }),
  body: z.string().min(1).max(65_536),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  id: z.uuidv7(), repoId: z.string().min(1), workerId: z.uuidv7(), revision: z.string().min(1),
});

const textFields = new Set(['id', 'kind', 'repoId', 'workerId', 'mode', 'queue', 'stream', 'prompt',
  'senderKind', 'expectedConversationRevision', 'afterRequestId', 'imageOnly', 'images', 'files', 'videos']);

/** Match the verified daemon's plain queued worktree text scope. The original
 * request is preserved, including false flags and empty attachment arrays. */
export function isVerifiedWorktreeText(wire: CodeRequest) {
  return !!wire.workerId && wire.mode !== 'in-place' && wire.senderKind === 'human' && !!wire.queue && !!wire.stream &&
    !!wire.expectedConversationRevision && !wire.imageOnly && !wire.images?.length && !wire.files?.length &&
    !wire.videos?.length && !wire.prompt.trimStart().startsWith('/') &&
    Object.entries(wire).every(([key, value]) => value === undefined || textFields.has(key));
}

const directFields = new Set([...textFields, 'replyTo', 'fastMode', 'provider', 'handoff', 'uploadedImages', 'uploadedFiles',
  'expectedBranch']);

/** What the agent on the same Mac takes without the relay: a queued message for a worktree or for
 * Main, with its attachments, reply tag and model choices. Commands, videos and resumed runs stay on
 * the relay. */
export function isSameMacSend(wire: CodeRequest) {
  return (wire.mode === 'in-place') !== !!wire.workerId && wire.senderKind === 'human' && !!wire.queue && !!wire.stream &&
    !!wire.expectedConversationRevision && !wire.videos?.length && !wire.prompt.trimStart().startsWith('/') &&
    Object.entries(wire).every(([key, value]) => value === undefined || directFields.has(key));
}

function sameScope(a: CodeReadScope, b: CodeReadScope) {
  return a.accountId === b.accountId && a.computerId === b.computerId &&
    a.deviceId === b.deviceId && a.protocol === b.protocol;
}

export function restoreFrozenCodeSend(value: unknown, wire: CodeRequest, digest: (body: string) => string) {
  const parsed = FrozenCodeSendSchema.safeParse(value);
  if (!parsed.success || !isVerifiedWorktreeText(wire)) return;
  const saved = parsed.data;
  const frozen = freezeCodeSend(saved.scope, wire, digest);
  if (frozen.id === saved.id && frozen.repoId === saved.repoId && frozen.workerId === saved.workerId &&
      frozen.revision === saved.revision && frozen.body === saved.body && frozen.digest === saved.digest) return frozen;
}

type WriteGrant = {
  state: 'ready';
  scope: CodeReadScope;
  /** Unique to a route's authenticated channel and current controller grant. */
  generation: string;
  expiresAt: number;
  route: CodeSendRoute;
};

/** Installed clients supply this only after authenticating the paired write
 * transport. grant() checks explicit current authority for this request on
 * every call. Read sessions and relay presence cannot implement this contract. */
export type VerifiedCodeWriteProvider = {
  scope(): CodeReadScope | undefined;
  grant(kind: CodeSendRoute['kind'], input: FrozenCodeSend):
    WriteGrant | { state: 'unavailable' } | { state: 'denied'; reason: string };
};

const denied = { state: 'denied', reason: 'The Code write authorization changed. Your saved message is kept.' } as const;
const review = { state: 'review', reason: 'The computer could not safely confirm this saved message.' } as const;

export function verifiedCodeRoutes(provider: VerifiedCodeWriteProvider, now = Date.now): CodeSendRoute[] {
  return (['same-host', 'lan', 'relay'] as const).map(kind => {
    let receiptGeneration: string | undefined;
    const current = (input: FrozenCodeSend) => {
      const scope = provider.scope();
      if (!scope || !sameScope(scope, input.scope)) return denied;
      const grant = provider.grant(kind, input);
      if (grant.state !== 'ready') return grant;
      return grant.route.kind === kind && grant.generation && sameScope(grant.scope, input.scope) &&
        Number.isFinite(grant.expiresAt) && grant.expiresAt > now() ? grant : denied;
    };
    const run = async (op: 'send' | 'receipt', input: FrozenCodeSend): Promise<CodeSendReply> => {
      try {
        const before = current(input);
        if (before.state !== 'ready') return before;
        const { generation: originalGeneration, expiresAt: originalExpiry } = before;
        if (op === 'send' && receiptGeneration !== undefined && receiptGeneration !== originalGeneration)
          return review;
        const result = await before.route[op](input);
        // Keep a refusal from the peer. A new LAN grant can reconcile an unconfirmed write,
        // but a receipt from the retired grant cannot authorize another send.
        if (result.state === 'denied' || result.state === 'review') return result;
        const after = current(input);
        if (kind === 'lan' && result.state === 'unavailable' && after.state === 'ready' &&
            after.generation !== originalGeneration) return result;
        if (originalExpiry <= now()) return review;
        if (after.state === 'unavailable' && result.state === 'unavailable') return result;
        if (after.state !== 'ready' || after.generation !== originalGeneration) return review;
        if (op === 'receipt' && result.state === 'receipt') receiptGeneration = originalGeneration;
        return result;
      } catch {
        return review;
      }
    };
    return { kind, send: input => run('send', input), receipt: input => run('receipt', input) };
  });
}
