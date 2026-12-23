import { z } from 'zod';
import type { HarnessResponse } from './types.js';

const base = z.strictObject({ id: z.uuidv7() });
const history = z.strictObject({ action: z.literal('history'), repoId: z.string().min(1).max(300),
  revision: z.string().min(1).max(256).optional() });
const requestSchema = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('getConfig') }),
  base.extend({ kind: z.literal('workspaces'), command: z.union([
    history.extend({ checkout: z.literal(true) }), history.extend({ workerId: z.uuidv7() }),
  ]) }),
]);
export type CodeReadRequest = z.infer<typeof requestSchema>;
export type CodeReadResult<T = HarnessResponse> = { state: 'ready'; value: T } |
  { state: 'unavailable' } | { state: 'denied'; reason: string };

export type CodeReadScope = { accountId: string; deviceId: string; computerId: string; protocol: number };
export type DirectReadRoute = 'same-host' | 'lan';
export type DirectReadEvidence = {
  route: DirectReadRoute;
  state: 'verified' | 'denied' | 'unavailable';
  verifiedUntil?: number;
};
export type VerifiedReadSession = {
  scope: CodeReadScope;
  expiresAt: number;
  read(request: CodeReadRequest, signal?: AbortSignal): Promise<CodeReadResult>;
};

function sameScope(a: CodeReadScope, b: CodeReadScope) {
  return a.accountId === b.accountId && a.deviceId === b.deviceId && a.computerId === b.computerId && a.protocol === b.protocol;
}

const unavailable = { state: 'unavailable' } as const;
const scopeChanged = { state: 'denied', reason: 'The verified connection scope changed.' } as const;
const invalidSession = { state: 'denied', reason: 'The direct read session is invalid or expired.' } as const;

/** Explicit verification results only. Direct sessions have no control, write, or replay interface. */
export class CodeReadRoutes {
  private scope?: CodeReadScope;
  private epoch = 0;
  private sessions = new Map<DirectReadRoute, CodeReadResult<VerifiedReadSession>>();
  private probes = new Map<DirectReadRoute, Promise<CodeReadResult<VerifiedReadSession>>>();
  private observations = new Map<DirectReadRoute, DirectReadEvidence>();

  constructor(private readonly now = Date.now) {}

  bind(scope?: CodeReadScope) {
    if (scope && this.scope && sameScope(scope, this.scope)) return;
    this.scope = scope && { ...scope };
    this.epoch++;
    this.sessions.clear();
    this.probes.clear();
    this.observations.clear();
  }

  /** Recent direct read evidence for display only. Reading it never opens a connection. */
  directEvidence(scope: Omit<CodeReadScope, 'protocol'> & { protocol?: number }): DirectReadEvidence[] {
    if (!this.scope || !sameScope(this.scope, { ...scope, protocol: scope.protocol ?? this.scope.protocol })) return [];
    return Array.from(this.observations.values(), evidence => ({ ...evidence }));
  }

  private observe(route: DirectReadRoute, result: CodeReadResult<unknown>, expiresAt?: number) {
    this.observations.set(route, result.state === 'ready'
      ? { route, state: 'verified', verifiedUntil: Math.min(expiresAt ?? Infinity, this.now() + 30_000) }
      : { route, state: result.state });
  }

  observePair(computerId?: string, protocol?: number) {
    if (this.scope && ((computerId && computerId !== this.scope.computerId) ||
      (protocol !== undefined && protocol !== this.scope.protocol))) this.bind();
  }

  /** The adapter authenticates the peer before returning ready. Keep any previous session during the probe. */
  probe(route: DirectReadRoute, connect: (scope: Readonly<CodeReadScope>) => Promise<CodeReadResult<VerifiedReadSession>>) {
    const scope = this.scope, epoch = this.epoch;
    if (!scope) return Promise.resolve(scopeChanged);
    const pending = this.probes.get(route);
    if (pending) return pending;
    const task = Promise.resolve().then(() => epoch === this.epoch ? connect({ ...scope }) : scopeChanged).then(result => {
      if (epoch !== this.epoch) return scopeChanged;
      if (result.state === 'ready' && (!sameScope(result.value.scope, scope) ||
          !Number.isFinite(result.value.expiresAt) || result.value.expiresAt <= this.now())) result = invalidSession;
      this.observe(route, result, result.state === 'ready' ? result.value.expiresAt : undefined);
      if (result.state !== 'unavailable') this.sessions.set(route, result);
      return result;
    }).finally(() => { if (this.probes.get(route) === task) this.probes.delete(route); });
    this.probes.set(route, task);
    return task;
  }

  async read(input: CodeReadRequest, relay: {
    pair(): { computerId?: string; protocol?: number } | undefined;
    read(request: CodeReadRequest): Promise<CodeReadResult>;
  }, signal?: AbortSignal): Promise<CodeReadResult> {
    const scope = this.scope, epoch = this.epoch;
    const parsed = requestSchema.safeParse(input);
    if (!scope || !parsed.success) return scopeChanged;
    const request = parsed.data;
    const correlated = (result: CodeReadResult): CodeReadResult => {
      const kind = request.kind === 'getConfig' ? 'config' : 'workspaces';
      if (result.state === 'ready' && (result.value.kind !== kind || result.value.requestId !== request.id))
        return { state: 'denied', reason: 'The read response did not match the request.' };
      return result;
    };
    for (const route of ['same-host', 'lan'] as const) {
      signal?.throwIfAborted();
      const session = this.sessions.get(route);
      if (!session || session.state === 'unavailable') continue;
      if (session.state === 'denied') return session;
      if (!sameScope(session.value.scope, scope) || session.value.expiresAt <= this.now()) return invalidSession;
      const result = await session.value.read(request, signal);
      signal?.throwIfAborted();
      if (epoch !== this.epoch || this.sessions.get(route) !== session) return scopeChanged;
      if (session.value.expiresAt <= this.now()) return invalidSession;
      const checked = correlated(result);
      this.observe(route, checked, session.value.expiresAt);
      if (checked.state !== 'unavailable') return checked;
    }
    signal?.throwIfAborted();
    const relayState = () => {
      const pair = relay.pair();
      if (!pair) return unavailable;
      if ((pair.computerId && pair.computerId !== scope.computerId) ||
          (pair.protocol !== undefined && pair.protocol !== scope.protocol)) return scopeChanged;
      if (!pair.computerId || pair.protocol === undefined) return unavailable;
    };
    const blocked = relayState();
    if (blocked) return blocked;
    const result = await relay.read(request);
    signal?.throwIfAborted();
    return epoch === this.epoch ? relayState() ?? correlated(result) : scopeChanged;
  }
}
