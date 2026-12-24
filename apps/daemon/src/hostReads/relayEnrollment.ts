import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HOST_READ_CONTROL_PATH, HostReadEvidenceSchema, isHostedApiUrl, type HostReadEvidence } from '@lucidity/shared';
import type { HostReadGrants, HostReadLocalBinding, HostReadScope } from './grants.js';

export type HostReadInstallation = {
  apiUrl: string; apiKey: string; computerId: string; version: string; protocol: number; installationProof?: string;
};

export function hostReadLocalBinding({ apiUrl, apiKey, computerId, version, protocol, installationProof }: HostReadInstallation): HostReadLocalBinding | undefined {
  if (!isHostedApiUrl(apiUrl) || !apiKey.startsWith('luc_pc_')) return;
  return { host: createHash('sha256').update(apiKey).digest('hex'), computerId, version, protocol,
    ...(installationProof ? { hostProof: createHash('sha256').update(installationProof).digest('hex') } : {}) };
}

/** The control response arrives over a dedicated authenticated HTTPS request.
 * No bridged room frame, socket request or local client can supply evidence.
 * Installed startup does not create this poller while the feature is gated.
 */
export class RelayHostReadEnrollment<Evidence = HostReadEvidence> {
  private pending?: Promise<'ready' | 'denied' | 'unavailable'>;

  constructor(private readonly options: {
    installation(): HostReadInstallation | undefined;
    grants: Pick<HostReadGrants, 'revision' | 'offerLapsed'> & {
      revoke(expected?: number): Promise<unknown>;
      acceptRelay(input: Evidence, allowed: HostReadScope, expected: number, current: () => boolean): Promise<boolean>;
    };
    scope(): HostReadScope | undefined;
    fetch?: typeof fetch;
    /** Another grant kind polls its own route and parses its own strict shape. */
    control?: { path: string; evidence: { safeParse(value: unknown): { success: true; data: Evidence } | { success: false } } };
  }) {}

  refresh(signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve('unavailable' as const);
    if (this.pending) return this.pending;
    const task = this.poll(signal).finally(() => { if (this.pending === task) this.pending = undefined; });
    this.pending = task;
    return task;
  }

  private async poll(signal: AbortSignal): Promise<'ready' | 'denied' | 'unavailable'> {
    const { installation, grants, scope } = this.options;
    const control = this.options.control ?? { path: HOST_READ_CONTROL_PATH,
      evidence: HostReadEvidenceSchema as unknown as NonNullable<typeof this.options.control>['evidence'] };
    const expected = grants.revision;
    const installed = structuredClone(installation());
    const allowed = structuredClone(scope());
    const deny = async () => {
      await grants.revoke(expected);
      return 'denied' as const;
    };
    if (!installed || !allowed || !hostReadLocalBinding(installed)) return deny();
    const current = () => isDeepStrictEqual(installed, installation()) && isDeepStrictEqual(allowed, scope());
    const budget = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(new URL(control.path, installed.apiUrl), {
        headers: { Authorization: `Bearer ${installed.apiKey}` }, redirect: 'error', signal: budget,
      });
    } catch { return signal.aborted || current() ? 'unavailable' : deny(); }
    if (signal.aborted) return 'unavailable';
    if (grants.revision !== expected) return 'denied';
    if (!current()) return deny();
    if (budget.aborted || response.status >= 500 || response.status === 429) return 'unavailable';
    // A newer offer replaced the one being checked. The next poll reads it.
    if (response.status === 409) return 'unavailable';
    // No offer is waiting. Once the accepted one has lapsed this says nothing about the grant, for
    // example when Desktop is closed. While it is still live, the relay has withdrawn it.
    if (response.status === 204) return grants.offerLapsed() ? 'unavailable' : deny();
    if (response.status !== 200) return deny();
    const parsed = control.evidence.safeParse(await response.json().catch(() => undefined));
    if (signal.aborted) return 'unavailable';
    if (!current()) return deny();
    if (budget.aborted) return 'unavailable';
    if (!parsed.success) return deny();
    return await grants.acceptRelay(parsed.data, allowed, expected, () => !budget.aborted && current()) ? 'ready' : 'denied';
  }
}
