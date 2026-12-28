import type { CodeReadScope, CodeSendReply, FrozenCodeSend } from '@lucidity/shared';
import type { VerifiedCodeWriteProvider } from '@lucidity/shared/client-code-writes';
import { isPairedLanAddress, PairedLanReadError, samePairedLanScope } from '@lucidity/shared/paired-lan-reads';
import { pairedLanWriteBody, pairedLanWriteDenied, pairedLanWriteReply } from '@lucidity/shared/paired-lan-writes';
import type { MobileLanOwner } from './mobileLanReads';
import type { LanGrant } from './pairedLanGrant';
import { MobileLanKeyUnavailable, MobileLanPermissionDenied, MobileLanSelectionChanged } from './pairedLanReadRoute';

const unsent = { state: 'unavailable', unsent: true } as const;
const unconfirmed = { state: 'unavailable' } as const;

function beforeDeadline<T>(budget: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  const timer = setTimeout(() => controller.abort(), budget);
  return Promise.race([Promise.resolve().then(() => run(controller.signal)), timeout]).finally(() => clearTimeout(timer));
}

/** Only sends and receipt checks start native discovery. The agent rechecks the grant on every request. */
export function mobileLanWrites(owner: MobileLanOwner, state: (fallback?: CodeReadScope) => {
  scope?: CodeReadScope; tenure?: number; relayReady: boolean;
}, now = Date.now): VerifiedCodeWriteProvider & {
  canTry(computerId: string, repoId: string, workerId: string): boolean;
} {
  const scope = () => state(owner.granted()?.scope).scope;
  function grantFor(computerId: string, repoId: string, workerId: string) {
    const grant = owner.granted();
    const live = state(grant?.scope);
    if (grant && live.scope && live.tenure !== undefined && live.tenure === grant.writeTenure && computerId === live.scope.computerId &&
        samePairedLanScope(live.scope, grant.scope) && grant.current?.() !== false && grant.expiresAt > now() &&
        grant.write?.worktrees.some(item => item.repoId === repoId && item.workerId === workerId)) return grant;
  }

  async function run(kind: 'send' | 'receipt', input: FrozenCodeSend, held: LanGrant): Promise<CodeSendReply> {
    const live = () => grantFor(input.scope.computerId, input.repoId, input.workerId)?.id === held.id;
    if (!live()) return unsent;
    const quick = state(held.scope).relayReady;
    let unsubscribe: (() => void) | undefined;
    let posting = false;
    try {
      unsubscribe = owner.subscribe(() => {});
      const body = pairedLanWriteBody(kind, { scope: held.scope, leaseId: held.id, expiresAt: held.expiresAt }, input);
      const { enrollment, transport, addresses } = await beforeDeadline(quick ? 200 : 1500, async signal => {
        const { enrollment, transport } = await owner.select(input.scope, signal);
        if (!transport.postWrite || !live() || signal.aborted) return { enrollment, transport, addresses: [] };
        const addresses = await transport.resolveLocal(enrollment.hostname, signal);
        return { enrollment, transport, addresses: [...new Set(addresses.filter(isPairedLanAddress))].slice(0, 4) };
      });
      if (!transport.postWrite || !addresses.length || !live()) return unsent;
      const post = transport.postWrite;
      // Recheck relay availability before the expensive phase in case it came back during lookup.
      const fast = quick || state(held.scope).relayReady;
      return await beforeDeadline(fast ? 1_000 : 5_000, async signal => {
        for (const address of addresses) {
          if (!live() || signal.aborted) return unsent;
          posting = true;
          try {
            const reply = await post(enrollment.identityHandle, { ...enrollment, address }, body, signal, fast ? 200 : 800);
            const result = pairedLanWriteReply(reply.status, reply.body);
            if (result.state === 'denied' && owner.granted()?.id === held.id) held.refused?.();
            return result;
          } catch (error) {
            if (!(error instanceof PairedLanReadError) || error.code !== 'unreachable') throw error;
            posting = false;
          }
        }
        return unsent;
      });
    } catch (error) {
      if (error instanceof MobileLanPermissionDenied || error instanceof MobileLanKeyUnavailable) return unsent;
      if (error instanceof MobileLanSelectionChanged) return posting ? unconfirmed : unsent;
      if (error instanceof PairedLanReadError && error.code === 'denied') {
        if (!posting && !live()) return unsent;
        if (owner.granted()?.id === held.id) held.refused?.();
        return pairedLanWriteDenied;
      }
      return posting ? unconfirmed : unsent;
    } finally {
      unsubscribe?.();
    }
  }

  return {
    scope,
    canTry: (computerId, repoId, workerId) => !!grantFor(computerId, repoId, workerId),
    grant(kind, input) {
      if (kind !== 'lan') return unsent;
      const grant = grantFor(input.scope.computerId, input.repoId, input.workerId);
      if (!grant || !samePairedLanScope(grant.scope, input.scope)) return unsent;
      return { state: 'ready', scope: grant.scope, generation: grant.id, expiresAt: grant.expiresAt,
        route: { kind, send: input => run('send', input, grant), receipt: input => run('receipt', input, grant) } };
    },
  };
}
