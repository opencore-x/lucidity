import { codeReceiptDecision } from './codeDelivery.js';
import { CodeRequestSchema } from './schemas/harness.js';
import type { CodeReadScope } from './codeReadRoutes.js';
import type { WorkspaceSnapshot } from './workspaces.js';

export type FrozenCodeSend = Readonly<{
  scope: Readonly<CodeReadScope>;
  body: string;
  digest: string;
  id: string;
  repoId: string;
  workerId: string;
  revision: string;
}>;

export type CodeSendReply =
  | { state: 'receipt'; value: NonNullable<WorkspaceSnapshot['delivery']> }
  | { state: 'unavailable'; unsent?: true }
  /** The relay client is following the acknowledgement itself. */
  | { state: 'submitted' }
  | { state: 'denied' | 'review'; reason: string };

export type CodeSendRoute = {
  kind: 'same-host' | 'lan' | 'relay';
  receipt(input: FrozenCodeSend): Promise<CodeSendReply>;
  send(input: FrozenCodeSend): Promise<CodeSendReply>;
};

/** A frozen message for a worktree, or for Main when it names no worker. Only the same-Mac route
 * takes Main. */
export type CodeSendMessage = Omit<FrozenCodeSend, 'workerId'> & { readonly workerId?: string };

function freeze(scope: CodeReadScope, input: unknown, digest: (body: string) => string, main: boolean): CodeSendMessage {
  const request = CodeRequestSchema.parse(input);
  const addressed = request.mode === 'in-place' ? main && !request.workerId : !!request.workerId;
  if (!addressed || !request.queue || !request.stream || !request.expectedConversationRevision || request.senderKind !== 'human')
    throw new Error('Select a revisioned worktree for this queued Code message.');
  const body = JSON.stringify(request);
  return Object.freeze({ scope: Object.freeze({ ...scope }), body, digest: digest(body), id: request.id, repoId: request.repoId,
    ...(request.workerId ? { workerId: request.workerId } : {}), revision: request.expectedConversationRevision });
}

export function freezeCodeSend(scope: CodeReadScope, input: unknown, digest: (body: string) => string) {
  return freeze(scope, input, digest, false) as FrozenCodeSend;
}

export function freezeSameMacSend(scope: CodeReadScope, input: unknown, digest: (body: string) => string) {
  return freeze(scope, input, digest, true);
}

/** Route adapters distinguish transport loss from a server denial. The outbox
 * persists the frozen body and scope before dispatch and supplies it on recovery. */
export async function deliverFrozenCode(input: FrozenCodeSend, host: {
  recovering: boolean;
  waitForRoute?: boolean;
  current(): { scope: CodeReadScope; repoId: string; workerId: string; revision: string } | undefined;
  save(input: FrozenCodeSend): Promise<void>;
  routes: readonly CodeSendRoute[];
}): Promise<CodeSendReply> {
  const current = () => {
    const state = host.current();
    return state?.revision === input.revision && state.repoId === input.repoId && state.workerId === input.workerId &&
      state.scope.accountId === input.scope.accountId &&
      state.scope.computerId === input.scope.computerId && state.scope.deviceId === input.scope.deviceId &&
      state.scope.protocol === input.scope.protocol;
  };
  const changed = { state: 'review', reason: 'The saved message scope changed.' } as const;
  const uncertain = { state: 'review', reason: 'Review the saved message before sending again.' } as const;
  if (!current()) return changed;
  if (!host.recovering) await host.save(input);
  let reconcile = host.recovering;
  for (const kind of ['same-host', 'lan', 'relay'] as const) {
    const route = host.routes.find(candidate => candidate.kind === kind);
    if (!route) continue;
    if (!current()) return changed;
    if (reconcile) {
      const receipt = await route.receipt(input);
      if (!current()) return changed;
      if (receipt.state === 'unavailable') continue;
      if (receipt.state !== 'receipt') return receipt;
      const decision = codeReceiptDecision(receipt.value, input.id, input.revision, input.digest);
      if (decision === 'accepted') return receipt;
      if (decision === 'unavailable' && host.waitForRoute) continue;
      if (decision !== 'resend') return uncertain;
    }
    const reply = await route.send(input);
    if (!current()) return changed;
    if (reply.state === 'unavailable') { reconcile ||= !reply.unsent; continue; }
    if (reply.state !== 'receipt') return reply;
    return codeReceiptDecision(reply.value, input.id, input.revision, input.digest) === 'accepted' ? reply : uncertain;
  }
  return reconcile && !host.waitForRoute ? uncertain : { state: 'unavailable' };
}
