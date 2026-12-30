import type { CodeReadScope, CodeSendMessage, CodeSendRoute } from '@lucidity/shared';

type Route = CodeSendRoute['kind'];
type WriteBinding = {
  route: Route;
  sessionId: string;
  pairingGeneration: string;
  peer: CodeReadScope;
  runtimeVersion: string;
};

export type PairedCodeChannel = WriteBinding & { expiresAt: number };
export type CodeWriteGrant = WriteBinding & {
  scope: 'code:write';
  controllerGeneration: string;
  expiresAt: number;
  worktrees: readonly { repoId: string; workerId: string }[];
  /** Repositories whose Main is covered. Only a same-Mac grant names any. */
  checkouts?: readonly string[];
};

/** Server-owned lookups. A channel ID is assigned by its authenticated
 * connection, never obtained from a request body or reused for a new channel.
 * Pairing removal, re-pairing and disconnect must revoke the old binding immediately.
 * The separate grant lookup requires explicit Code write authority. */
export type CodeWriteAuthority = {
  pairedChannel(route: Route, sessionId: string): PairedCodeChannel | undefined;
  writeGrant(route: Route, sessionId: string): CodeWriteGrant | undefined;
};

export function sameCodeDaemon(a: Omit<CodeReadScope, 'deviceId'>, b: Omit<CodeReadScope, 'deviceId'>) {
  return a.accountId === b.accountId && a.computerId === b.computerId && a.protocol === b.protocol;
}

const samePeer = (a: CodeReadScope, b: CodeReadScope) => a.deviceId === b.deviceId && sameCodeDaemon(a, b);
const live = (expiresAt: number, now: number) => Number.isFinite(expiresAt) && expiresAt > now;

export function grantCovers(grant: Pick<CodeWriteGrant, 'worktrees' | 'checkouts'>, { repoId, workerId }: { repoId: string; workerId?: string }) {
  return workerId ? grant.worktrees.some(item => item.repoId === repoId && item.workerId === workerId) :
    !!grant.checkouts?.includes(repoId);
}

export function verifyCodeWriteSession(
  authority: CodeWriteAuthority | undefined,
  route: Route,
  sessionId: string,
  controller: { peer: CodeReadScope; runtimeVersion: string; generation: string },
  request: CodeSendMessage,
  now: number,
): boolean {
  if (!authority || !sessionId || !controller.runtimeVersion || !request?.scope ||
      !samePeer(controller.peer, request.scope)) return false;
  try {
    const pairing = authority.pairedChannel(route, sessionId);
    if (!pairing || pairing.route !== route || pairing.sessionId !== sessionId ||
        !pairing.pairingGeneration || !samePeer(pairing.peer, controller.peer) ||
        pairing.runtimeVersion !== controller.runtimeVersion || !live(pairing.expiresAt, now)) return false;

    const grant = authority.writeGrant(route, sessionId);
    return !!grant && grant.scope === 'code:write' && grant.route === route && grant.sessionId === sessionId &&
      grant.pairingGeneration === pairing.pairingGeneration && samePeer(grant.peer, pairing.peer) &&
      grant.runtimeVersion === pairing.runtimeVersion && grant.controllerGeneration === controller.generation &&
      live(grant.expiresAt, now) &&
      grantCovers(grant, request);
  } catch {
    // Failure to establish current authority is a denial, not a routing failure.
    return false;
  }
}
