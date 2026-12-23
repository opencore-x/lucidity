import { nodePairedLanReadClient, type PairedLanNodeEnrollment } from '@lucidity/shared/paired-lan-node';
import { matchesPairedLanHistoryScope, samePairedLanScope } from '@lucidity/shared/paired-lan-reads';
import type { CodeReadRequest, CodeReadResult, CodeReadRoutes, CodeReadScope, VerifiedReadSession } from '@lucidity/shared';

type Enrollment = {
  scope: CodeReadScope;
  leaseId: string;
  expiresAt: number;
  transport: PairedLanNodeEnrollment;
};
type Probe = CodeReadResult<VerifiedReadSession>;
const denied = { state: 'denied', reason: 'The paired LAN read enrollment is invalid or no longer current.' } as const;

function waitForProbe(task: Promise<Probe>, signal: AbortSignal) {
  return new Promise<Probe>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** One verified enrollment per lifetime. The connection owner binds and clears the supervisor. */
export function startDesktopPairedLanReads(options: {
  enabled?: boolean;
  enrollment?: Enrollment;
  routes: Pick<CodeReadRoutes, 'probe'>;
  /** Checks the enrolled account, device, computer and compatible build against current authority. */
  current(): boolean;
  signal: AbortSignal;
  /** Use the supervisor's normal read entry point, including its verified relay fallback. */
  route(request: CodeReadRequest, signal: AbortSignal): Promise<CodeReadResult>;
  resolveLocal: NonNullable<Parameters<typeof nodePairedLanReadClient>[1]>;
}) {
  const { enrollment, signal, routes } = options;
  if (!options.enabled || !enrollment || !options.resolveLocal || signal.aborted) return;
  const { leaseId, expiresAt, transport } = enrollment;
  const enrolledScope = { ...enrollment.scope };
  const lifetime = new AbortController();
  const life = AbortSignal.any([signal, lifetime.signal]);
  const live = () => {
    if (life.aborted) return false;
    if (!options.current() || expiresAt <= Date.now()) lifetime.abort();
    return !life.aborted;
  };
  let pending: Promise<Probe> | undefined;
  let result: Probe | undefined;
  const verify = (): Promise<Probe> => {
    if (!live() || !leaseId || !Number.isSafeInteger(expiresAt)) return Promise.resolve(denied);
    if (result) return Promise.resolve(result);
    if (pending) return pending;
    let verified: VerifiedReadSession | undefined;
    pending = routes.probe('lan', async scope => {
      if (!live() || !samePairedLanScope(scope, enrolledScope)) return denied;
      try {
        const client = nodePairedLanReadClient(transport, options.resolveLocal);
        const probe = await client.probe(scope, life, { leaseId, expiresAt });
        if (!live()) return denied;
        if (probe.state !== 'ready') return probe;
        verified = { ...probe.value, read: async (request, abort) => {
          abort?.throwIfAborted();
          if (!live() || (request.kind === 'workspaces' && !request.command.revision)) return denied;
          try {
            const read = await probe.value.read(request, abort ? AbortSignal.any([abort, life]) : life);
            return live() ? read : denied;
          } catch (error) {
            if (!live()) return denied;
            throw error;
          }
        } };
        return { state: 'ready', value: verified };
      } catch { return denied; }
    }).then(probe => {
      if (!live() || (probe.state === 'ready' && probe.value !== verified)) return denied;
      if (probe.state !== 'unavailable') result = probe;
      return probe;
    }).finally(() => { pending = undefined; });
    return pending;
  };

  return {
    async read(request: CodeReadRequest, abort: AbortSignal): Promise<CodeReadResult> {
      abort.throwIfAborted();
      if (!live() || (request.kind === 'workspaces' && !request.command.revision)) return denied;
      const input = request.kind === 'workspaces' ? { ...request, command: { ...request.command } } : { ...request };
      const active = AbortSignal.any([abort, life]);
      try {
        const probe = await waitForProbe(verify(), active);
        if (!live() || probe.state === 'denied') return denied;
        const reply = await options.route(input, active);
        abort.throwIfAborted();
        if (reply.state === 'ready' && input.kind === 'workspaces' &&
            (reply.value.kind !== 'workspaces' || !matchesPairedLanHistoryScope(input.command, reply.value.snapshot))) return denied;
        return live() ? reply : denied;
      } catch (error) {
        abort.throwIfAborted();
        if (!live()) return denied;
        throw error;
      }
    },
    async close() {
      lifetime.abort();
      await pending;
    },
  };
}
