import type { HarnessRequest } from '../../packages/shared/src/index.js';

type Principal = { account: string; computer: string; device: string; protocol: number; token: string };
export type Grant = Principal & { expiresAt: number; write: boolean; workers: ReadonlySet<string> };

export class LocalFixtureAuthority {
  private readonly grants = new Map<string, Grant>();
  private readonly turnScopes = new Map<string, string>();
  revision = 1;

  constructor(private readonly now: () => number, readonly repository: string, private controller: string,
    private readonly protocol: number) {}

  provision(grant: Grant) { this.grants.set(grant.device, grant); }
  revoke(device: string) { this.grants.delete(device); }
  transfer(device: string) { this.controller = device; this.revision++; }
  controls(device: string) { return this.controller === device; }

  session(identity: Principal, daemonProtocol: number | undefined) {
    const grant = this.grants.get(identity.device);
    if (!grant || identity.account !== grant.account || identity.computer !== grant.computer ||
        identity.token !== grant.token || this.now() >= grant.expiresAt ||
        identity.protocol !== this.protocol || daemonProtocol !== this.protocol) return;
    return grant;
  }

  check(grant: Grant, request: HarnessRequest, revision?: number): string | undefined {
    const worker = (repoId?: string, workerId?: string) =>
      repoId === this.repository && !!workerId && grant.workers.has(workerId);
    const ownsTurn = (id: string) => {
      const idScope = this.turnScopes.get(id);
      return !!idScope && grant.workers.has(idScope);
    };
    if (request.kind === 'repos' || request.kind === 'getConfig') return;
    if (request.kind === 'pull') return ownsTurn(request.targetId) ? undefined : 'scope_refused';
    if (request.kind === 'workspaces') {
      const { action, repoId, workerId, checkout } = request.command;
      if (checkout || (repoId && repoId !== this.repository) || (workerId && !worker(repoId, workerId))) return 'scope_refused';
      if (['list', 'settings'].includes(action)) return;
      if (['history', 'delivery-status', 'model-settings'].includes(action) && worker(repoId, workerId)) return;
      // Creation here is fixture provisioning within the finite preauthorized set.
      if (action !== 'create' || !worker(repoId, workerId)) return 'scope_refused';
    } else if (request.kind === 'code') {
      if (!worker(request.repoId, request.workerId) || !request.queue || request.mode === 'in-place' ||
          request.senderKind !== 'human' || request.agentMessage || request.scheduledTaskId ||
          request.teamRequest || request.agentContinuationOf || request.images?.length ||
          request.uploadedFiles?.length || request.uploadedImages?.length || request.files?.length ||
          request.videos?.length) return 'scope_refused';
      const existing = this.turnScopes.get(request.id);
      if (existing && existing !== request.workerId) return 'scope_refused';
    } else if (request.kind === 'permission') {
      if (!ownsTurn(request.targetId)) return 'scope_refused';
    } else if (request.kind === 'workspace-io') {
      if (!worker(request.command.repoId, request.command.workerId) || request.command.checkout ||
          !['terminalWrite', 'terminalResize'].includes(request.command.operation.action)) return 'scope_refused';
    } else {
      return 'scope_refused';
    }
    if (!grant.write || !this.controls(grant.device) || revision !== this.revision) return 'control_refused';
    if (request.kind === 'code') this.turnScopes.set(request.id, request.workerId!);
  }
}
