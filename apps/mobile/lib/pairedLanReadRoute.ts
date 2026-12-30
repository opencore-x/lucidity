import type { CodeReadResult, CodeReadRoutes, VerifiedReadSession } from '@lucidity/shared';
import {
  pairedLanReadClient, PairedLanReadError, throwIfLanReadAborted, type PairedLanReadIo, type PairedLanTarget,
} from '@lucidity/shared/paired-lan-reads';

/** The handle refers to native-held, enrolled mTLS credentials. */
export type MobileLanEnrollment = PairedLanTarget & { identityHandle: string };

export class MobileLanPermissionDenied extends PairedLanReadError {
  constructor() { super('denied'); }
}

export class MobileLanKeyUnavailable extends PairedLanReadError {
  constructor() { super('denied'); }
}

export class MobileLanSelectionChanged extends PairedLanReadError {
  constructor() { super('denied'); }
}

export const localNetworkDenied = { state: 'denied', reason: 'Local network access is off.' } as const;
export const localKeyUnavailable = { state: 'denied', reason: 'This phone cannot use its paired Wi-Fi key.' } as const;

export type MobileLanTransport = {
  resolveLocal: PairedLanReadIo['resolveLocal'];
  /** The native transport verifies both peers using the credentials for this handle. */
  post(identityHandle: string, ...args: Parameters<PairedLanReadIo['post']>): ReturnType<PairedLanReadIo['post']>;
  postWrite?: MobileLanTransport['post'];
};

type RouteProbe = Pick<CodeReadRoutes, 'probe'>;
type ProbeResult = Promise<CodeReadResult<VerifiedReadSession>>;
type LanEnrollmentState = {
  enrollment?: MobileLanEnrollment;
  transport?: MobileLanTransport;
  lifetime: AbortController;
  probe?: ProbeResult;
  previousProbe?: ProbeResult;
};
const enrollments = new WeakMap<RouteProbe, LanEnrollmentState>();
const withdrawn = { state: 'denied', reason: 'The paired LAN enrollment changed.' } as const;

/** The caller also retires the supervisor binding when its scope changes. */
export function retireMobileLanReadRoute(routes: RouteProbe) {
  const previous = enrollments.get(routes);
  enrollments.delete(routes);
  previous?.lifetime.abort();
}

async function whileEnrolled<T>(lifetime: AbortSignal, signal: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<CodeReadResult<T>>): Promise<CodeReadResult<T>> {
  if (signal) throwIfLanReadAborted(signal);
  if (lifetime.aborted) return withdrawn;
  const controller = new AbortController();
  let stop!: () => void;
  const stopped = new Promise<typeof withdrawn>(resolve => {
    stop = () => { resolve(withdrawn); controller.abort(); };
  });
  lifetime.addEventListener('abort', stop, { once: true });
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const result = await Promise.race([run(controller.signal), stopped]);
    if (signal) throwIfLanReadAborted(signal);
    return lifetime.aborted ? withdrawn : result;
  } finally {
    lifetime.removeEventListener('abort', stop);
    signal?.removeEventListener('abort', stop);
  }
}

async function probeEnrollment(routes: RouteProbe, state: LanEnrollmentState, signal?: AbortSignal): ProbeResult {
  const lifetime = state.lifetime.signal;
  if (state.previousProbe) {
    // The supervisor coalesces probes. Let the retired one finish before offering the new credentials.
    await state.previousProbe.catch(() => {});
    state.previousProbe = undefined;
  }
  if (lifetime.aborted) return withdrawn;
  const { enrollment, transport } = state;
  const task = routes.probe('lan', async scope => {
    if (lifetime.aborted || !enrollment || !transport) return withdrawn;
    const { identityHandle, hostname, port } = enrollment;
    const localFailure = new WeakMap<AbortSignal, typeof localNetworkDenied | typeof localKeyUnavailable>();
    const observe = async <T>(signal: AbortSignal, operation: () => Promise<T>) => {
      try { return await operation(); }
      catch (error) {
        if (error instanceof MobileLanPermissionDenied) localFailure.set(signal, localNetworkDenied);
        if (error instanceof MobileLanKeyUnavailable) localFailure.set(signal, localKeyUnavailable);
        throw error;
      }
    };
    const read = <T>(abort: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<CodeReadResult<T>>) =>
      whileEnrolled(lifetime, abort, async current => {
        const result = await operation(current);
        return localFailure.get(current) ?? result;
      });
    let client: ReturnType<typeof pairedLanReadClient>;
    try {
      client = pairedLanReadClient({ hostname, port }, {
        resolveLocal: (hostname, abort) => observe(abort, () => transport.resolveLocal(hostname, abort)),
        post: (endpoint, body, abort, budget) => observe(abort, () =>
          transport.post(identityHandle, endpoint, body, abort, budget)),
      });
    } catch {
      return { state: 'denied', reason: 'The paired LAN enrollment is invalid.' };
    }
    const result = await read(signal, abort => client.probe(scope, abort));
    if (result.state !== 'ready') return result;
    const verified = result.value;
    return { state: 'ready', value: {
      ...verified,
      read: (request, abort) => read(abort, current => verified.read(request, current)),
    } };
  });
  state.probe = task;
  try {
    const result = await task;
    return lifetime.aborted ? withdrawn : result;
  } finally {
    if (state.probe === task) state.probe = undefined;
  }
}

export function probeMobileLanReadRoute(routes: RouteProbe, enrollment: MobileLanEnrollment | undefined,
  transport: MobileLanTransport | undefined, signal?: AbortSignal): ProbeResult {
  const current = enrollments.get(routes);
  const identity = enrollment?.identityHandle && transport ? enrollment : undefined;
  const native = identity ? transport : undefined;
  if (!current && !identity) return Promise.resolve({ state: 'unavailable' });
  if (current && current.transport === native && current.enrollment?.identityHandle === identity?.identityHandle &&
      current.enrollment?.hostname === identity?.hostname && current.enrollment?.port === identity?.port) {
    return probeEnrollment(routes, current, signal);
  }

  const next = { enrollment: identity && { ...identity }, transport: native, lifetime: new AbortController(),
    previousProbe: current?.probe ?? current?.previousProbe };
  enrollments.set(routes, next);
  current?.lifetime.abort();
  return probeEnrollment(routes, next, signal);
}
