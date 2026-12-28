import { randomUUID } from 'node:crypto';
import type { CodeSendMessage, CodeSendReply, CodeSendRoute, HarnessRequest, HostWriteTarget, HostWriteWorktree } from '@lucidity/shared';
import { grantCovers, type CodeWriteAuthority } from './codeWriteSessions.js';
import type { CodeHolder } from './relayCodeController.js';

export type DirectRoute = Exclude<CodeSendRoute['kind'], 'relay'>;
/** A frozen message. Its scope comes from the caller's grant, never from the request. */
export type DirectMessage = Omit<CodeSendMessage, 'scope'>;

/** What a transport has proved about its caller. See docs/direct-sends.md. */
export type DirectGrant = {
  accountId: string;
  computerId: string;
  /** The device as the relay names it when it holds Code control. */
  deviceId: string;
  protocol: number;
  version: string;
  /** Changes whenever the pairing behind the grant does. */
  pairingGeneration: string;
  /** `holder().generation` when the grant was issued. Control moving away and back needs a new grant. */
  controllerGeneration: string;
  expiresAt: number;
  worktrees: readonly HostWriteWorktree[];
  /** Repositories whose Main is covered. A Wi-Fi grant never names any. */
  checkouts?: readonly string[];
};

export type DirectController = {
  readonly fence: string;
  holder(): CodeHolder | undefined;
  route(kind: CodeSendRoute['kind'], sessionId: string): {
    send(input: CodeSendMessage): Promise<CodeSendReply>;
    receipt(input: CodeSendMessage): Promise<CodeSendReply>;
  };
  /** Runs a control request through the same handler as the relay's, and returns its answer. */
  act?(request: HarnessRequest): Promise<Record<string, unknown>>;
};

/** `unknown` is not a refusal: nothing was judged, and the caller may use another route. */
export type DirectAccess = 'allowed' | 'refused' | 'unknown';

const unjudged = { state: 'unavailable' } as const;
const refused = { state: 'denied', reason: 'The current Code write authorization does not cover this operation.' } as const;

const peer = (grant: DirectGrant) => ({ accountId: grant.accountId, computerId: grant.computerId,
  deviceId: grant.deviceId, protocol: grant.protocol });

/** The one place a message that did not come through the relay is admitted, whatever carried it.
 * The relay stays the authority on who holds Code control; this follows what it last said. */
export function createDirectWriteDoor(options: {
  accepting(): boolean;
  /** Whether this computer allows coding in Main. Asked on every use. */
  inPlace?(): boolean;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  let controller: DirectController | undefined;
  /** One authenticated request is one channel. Its ID never comes from the request. */
  const channels = new Map<string, { route: DirectRoute; grant(): DirectGrant | undefined }>();

  const open = (route: CodeSendRoute['kind'], sessionId: string) => {
    const channel = channels.get(sessionId);
    if (!channel || channel.route !== route) return;
    const grant = channel.grant();
    return grant && { grant, binding: { route, sessionId, pairingGeneration: grant.pairingGeneration,
      peer: peer(grant), runtimeVersion: grant.version, expiresAt: grant.expiresAt } };
  };
  const authority: CodeWriteAuthority = {
    pairedChannel: (route, sessionId) => open(route, sessionId)?.binding,
    writeGrant(route, sessionId) {
      const found = open(route, sessionId);
      if (!found || !controller) return;
      const checkouts = route === 'same-host' && options.inPlace?.() ? found.grant.checkouts : undefined;
      return { ...found.binding, scope: 'code:write', worktrees: found.grant.worktrees, checkouts,
        controllerGeneration: controller.holder()?.generation === found.grant.controllerGeneration ? controller.fence : '' };
    },
  };

  function access(grant: DirectGrant | undefined, target: HostWriteTarget): DirectAccess {
    // Before the relay has named anyone, or while the computer drains, nothing can be judged.
    if (!controller || !options.accepting()) return 'unknown';
    if (!grant || grant.expiresAt <= now()) return 'refused';
    const holder = controller.holder();
    if (!holder) return 'unknown';
    if (holder.accountId !== grant.accountId || holder.deviceId !== grant.deviceId || !grantCovers(grant, target))
      return 'refused';
    // Main coding can be switched off at any time. That says nothing about who may write, so the
    // grant's worktrees keep working.
    if (!target.workerId && !options.inPlace?.()) return 'unknown';
    return holder.generation === grant.controllerGeneration ? 'allowed' : 'unknown';
  }

  /** `grant` is read again at every check, so revoking it takes effect before the message is saved. */
  async function judge(kind: 'send' | 'receipt', route: DirectRoute, grant: () => DirectGrant | undefined,
    message: DirectMessage): Promise<CodeSendReply> {
    if (route !== 'same-host' && !message.workerId) return refused;
    const current = grant();
    const before = access(current, message);
    if (before !== 'allowed') return before === 'refused' ? refused : unjudged;
    const sessionId = randomUUID();
    channels.set(sessionId, { route, grant });
    try {
      const reply = await controller!.route(route, sessionId)[kind]({ ...message, scope: peer(current!) });
      if (reply.state === 'receipt') return reply;
      // Control can move, or the relay can register this computer again, while the gate is judging.
      // Only a refusal that still stands is final. Anything else is settled by asking for the receipt.
      const after = access(grant(), message);
      return after === 'allowed' || (after === 'refused' && reply.state === 'denied') ? reply : unjudged;
    } finally { channels.delete(sessionId); }
  }

  /** Stop, steer, a queue action or an approval. `owned` says the transport placed every turn it
   * names in `target`. */
  async function act(grant: () => DirectGrant | undefined, target: HostWriteTarget, request: HarnessRequest, owned: boolean) {
    const allowed = access(grant(), target);
    if (allowed !== 'allowed') return allowed;
    if (!controller?.act) return 'unknown';
    if (!owned) return { kind: 'control', requestId: request.id, accepted: false, message: 'That turn is not part of this conversation.' };
    return controller.act(request);
  }

  return {
    /** For the room client's gate. */
    authority,
    attach(next: DirectController | undefined) { controller = next; },
    /** Who holds Code control now, for a transport binding a new grant. */
    holder: () => controller?.holder(),
    access,
    act,
    send: (route: DirectRoute, grant: () => DirectGrant | undefined, message: DirectMessage) =>
      judge('send', route, grant, message),
    receipt: (route: DirectRoute, grant: () => DirectGrant | undefined, message: DirectMessage) =>
      judge('receipt', route, grant, message),
  };
}
export type DirectWriteDoor = ReturnType<typeof createDirectWriteDoor>;
