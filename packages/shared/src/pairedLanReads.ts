import { z } from 'zod';
import type { CodeReadResult, CodeReadScope, VerifiedReadSession } from './codeReadRoutes.js';
import { ConfigResponseSchema } from './schemas/harness.js';
import { WorkspaceSnapshotSchema } from './workspaces.js';
import { parseDiscoveryReply, type WorkspaceDiscoveryPage, type WorkspaceDiscoveryReply } from './workspaceDiscovery.js';

export const PAIRED_LAN_READ_PATH = '/v1/paired-reads';
export const PAIRED_LAN_REQUEST_BYTES = 16 * 1024;
export const PAIRED_LAN_REPLY_BYTES = 16 * 1024 * 1024;
const DIAL_BUDGET_MS = 800;

const peerScope = z.strictObject({
  accountId: z.string().min(1), deviceId: z.string().min(1), computerId: z.string().min(1),
  protocol: z.number().int().positive(),
});
export const PairedLanBindingSchema = z.strictObject({
  scope: peerScope, leaseId: z.string().min(1), expiresAt: z.number().int().positive(),
});
export const PairedLanProbeSchema = z.strictObject({ kind: z.literal('paired-lan-probe'), scope: peerScope });
export const PairedLanBoundReadSchema = z.strictObject({
  kind: z.literal('paired-lan-read'), binding: PairedLanBindingSchema, request: z.unknown(),
});
type PairedLanBinding = z.infer<typeof PairedLanBindingSchema>;

export function samePairedLanScope(a: CodeReadScope, b: CodeReadScope): boolean {
  return a.accountId === b.accountId && a.deviceId === b.deviceId && a.computerId === b.computerId && a.protocol === b.protocol;
}

type History = { action: 'history'; repoId: string; revision?: string };
export type PairedLanReadRequest = { id: string; senderKind?: 'human' } & (
  | { kind: 'getConfig' }
  | { kind: 'workspaces'; command: History & ({ checkout: true } | { workerId: string }) }
  | { kind: 'discoverWorkspaces'; page?: WorkspaceDiscoveryPage }
);

const historyReply = WorkspaceSnapshotSchema.pick({
  workers: true, checkout: true, runs: true, legacyMessages: true, continuationProvider: true, nextBefore: true,
}).strict();
export type PairedLanReadReply =
  | ReturnType<typeof ConfigResponseSchema.parse>
  | { kind: 'workspaces'; requestId: string; snapshot: ReturnType<typeof historyReply.parse> }
  | WorkspaceDiscoveryReply;

export class PairedLanReadError extends Error {
  /** `moved` is the peer saying its leased conversation has a newer revision. */
  constructor(readonly code: 'unreachable' | 'denied' | 'failed' | 'moved', options?: ErrorOptions) {
    super(`Paired LAN read ${code}.`, options);
  }
}

export type PairedLanTarget = Readonly<{ hostname: string; port: number }>;
export type PairedLanEndpoint = PairedLanTarget & { address: string };

/** Platform boundary for clients including React Native. Bind post to the enrolled TLS identity. */
export interface PairedLanReadIo {
  /** Resolve only on the local network. Return [] or unreachable for an unavailable peer. */
  resolveLocal(hostname: string, signal: AbortSignal): Promise<readonly string[]>;
  /**
   * POST JSON to the fixed path over mutually authenticated TLS, with no redirects.
   * Verify the enrolled server and hostname before sending. Bound the response in bytes.
   * Apply connectTimeoutMs only until TCP connects. Only pre-connect network failures are
   * unreachable. TLS and authorization denials are final.
   */
  post(endpoint: PairedLanEndpoint, body: string, signal: AbortSignal, connectTimeoutMs: number):
    Promise<{ status: number; body: string }>;
}

export function pairedLanTarget({ hostname, port }: PairedLanTarget): PairedLanTarget {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/i.test(hostname) ||
      !Number.isInteger(port) || port < 1 || port > 65535) throw new PairedLanReadError('denied');
  return { hostname: hostname.toLowerCase(), port };
}

/** This transport accepts IPv4 addresses on private, link-local and loopback networks. */
export function isPairedLanAddress(address: string): boolean {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return false;
  const octets = address.split('.').map(Number);
  if (octets.some(value => value > 255)) return false;
  const [first, second] = octets;
  return first === 10 || first === 127 || (first === 192 && second === 168) ||
    (first === 172 && second! >= 16 && second! <= 31) || (first === 169 && second === 254);
}

export function throwIfLanReadAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new Error('Paired LAN read cancelled.');
}

export function matchesPairedLanHistoryScope(command: Extract<PairedLanReadRequest, { kind: 'workspaces' }>['command'],
  { checkout, workers }: ReturnType<typeof historyReply.parse>,
  /** The relay also serves an archived Worker's history. A LAN lease never does. */
  archived = false): boolean {
  if ('workerId' in command) {
    const worker = workers[0];
    // Worker history has a fixed revision of 0 and no checkout projection.
    return !checkout && workers.length === 1 && worker?.workerId === command.workerId &&
      worker.repoId === command.repoId && (archived || worker.state !== 'archived') &&
      (command.revision === undefined || command.revision === '0');
  }
  return command.checkout === true && workers.length === 0 && checkout?.repoId === command.repoId &&
    !!checkout.revision && (command.revision === undefined || checkout.revision === command.revision);
}

function decodeReply(request: PairedLanReadRequest, body: string): PairedLanReadReply {
  try {
    const reply = JSON.parse(body);
    if (reply.requestId !== request.id) throw new PairedLanReadError('failed');
    if (request.kind === 'getConfig') return ConfigResponseSchema.parse(reply);
    if (request.kind === 'discoverWorkspaces') {
      const listed = parseDiscoveryReply(reply, request.id, request.page);
      if (!listed) throw new PairedLanReadError('failed');
      return listed;
    }
    if (request.kind !== 'workspaces' || reply.kind !== 'workspaces') throw new PairedLanReadError('failed');
    const snapshot = historyReply.parse(reply.snapshot);
    if (!matchesPairedLanHistoryScope(request.command, snapshot)) throw new PairedLanReadError('failed');
    return { kind: 'workspaces', requestId: request.id, snapshot };
  } catch (cause) {
    throw new PairedLanReadError('failed', { cause });
  }
}

export function pairedLanReadClient(enrolledTarget: PairedLanTarget, io: PairedLanReadIo) {
  const target = pairedLanTarget(enrolledTarget);
  async function post(body: string, signal: AbortSignal, options: {
    canPost?(): boolean; connectBudget?: number; lookupBudget?: number; localDenial?(): void;
  } = {}): ReturnType<PairedLanReadIo['post']> {
    throwIfLanReadAborted(signal);
    try {
      // Nothing has reached the peer yet, so a lookup that fails leaves the read to another route.
      // A denial is the platform's verdict on the enrollment itself, and stays one.
      const lookup = options.lookupBudget === undefined ? signal
        : AbortSignal.any([signal, AbortSignal.timeout(options.lookupBudget)]);
      const addresses = await io.resolveLocal(target.hostname, lookup).then(result => {
        throwIfLanReadAborted(lookup);
        return result;
      }).catch(cause => {
        if (cause instanceof PairedLanReadError && cause.code === 'denied') {
          if (!options.localDenial) throw cause;
          options.localDenial();
        }
        throw new PairedLanReadError('unreachable', { cause });
      });
      throwIfLanReadAborted(signal);
      const endpoints = [...new Set(addresses.filter(isPairedLanAddress))].slice(0, 4);
      const dialUntil = performance.now() + (options.connectBudget ?? DIAL_BUDGET_MS);
      for (const [index, address] of endpoints.entries()) {
        // Reserve time for the other addresses if this one does not connect.
        const connectTimeout = Math.floor((dialUntil - performance.now()) / (endpoints.length - index));
        if (connectTimeout < 1 || options.canPost?.() === false) break;
        let response;
        try {
          response = await io.post({ ...target, address }, body, signal, connectTimeout);
        } catch (error) {
          throwIfLanReadAborted(signal);
          if (error instanceof PairedLanReadError && error.code === 'unreachable') continue;
          throw error;
        }
        throwIfLanReadAborted(signal);
        return response;
      }
      throw new PairedLanReadError('unreachable');
    } catch (error) {
      throwIfLanReadAborted(signal);
      throw error;
    }
  }

  async function exchange(body: string, signal: AbortSignal): Promise<string> {
    const response = await post(body, signal);
    if (response.status === 401 || response.status === 403) throw new PairedLanReadError('denied');
    if (response.status === 409) throw new PairedLanReadError('moved');
    if (response.status !== 200 || response.body.length > PAIRED_LAN_REPLY_BYTES)
      throw new PairedLanReadError('failed');
    return response.body;
  }

  function failure(error: unknown, signal: AbortSignal): CodeReadResult<never> {
    throwIfLanReadAborted(signal);
    if (error instanceof PairedLanReadError && error.code === 'moved')
      return { state: 'unavailable', reason: 'workspace-changed' };
    return error instanceof PairedLanReadError && error.code === 'unreachable'
      ? { state: 'unavailable' }
      : { state: 'denied', reason: 'Could not verify the paired LAN read.' };
  }

  return {
    /** Send and receipt use the same pinned transport with their own HTTP status handling. */
    post,

    async read(request: PairedLanReadRequest, signal: AbortSignal): Promise<PairedLanReadReply> {
      const body = JSON.stringify(request);
      return decodeReply(JSON.parse(body), await exchange(body, signal));
    },

    /** The TLS peer supplies the live lease binding before the supervisor marks LAN ready. */
    async probe(scope: Readonly<CodeReadScope>, signal = new AbortController().signal,
      expectedGrant?: Readonly<Pick<PairedLanBinding, 'leaseId' | 'expiresAt'>>): Promise<CodeReadResult<VerifiedReadSession>> {
      try {
        const expected = { ...scope };
        const grant = expectedGrant && { ...expectedGrant };
        const body = JSON.stringify({ kind: 'paired-lan-probe', scope: expected });
        const binding = PairedLanBindingSchema.parse(JSON.parse(await exchange(body, signal)));
        if (!samePairedLanScope(expected, binding.scope) || binding.expiresAt <= Date.now())
          throw new PairedLanReadError('denied');
        if (grant && (binding.leaseId !== grant.leaseId || binding.expiresAt !== grant.expiresAt))
          throw new PairedLanReadError('denied');
        const expired = { state: 'denied', reason: 'The paired LAN read lease expired.' } as const;
        return { state: 'ready', value: {
          scope: { ...binding.scope },
          expiresAt: binding.expiresAt,
          async read(request, readSignal = new AbortController().signal) {
            throwIfLanReadAborted(readSignal);
            if (binding.expiresAt <= Date.now()) return expired;
            try {
              const body = JSON.stringify({ kind: 'paired-lan-read', binding, request });
              const expected = JSON.parse(body).request;
              const reply = await exchange(body, readSignal);
              return binding.expiresAt <= Date.now() ? expired : { state: 'ready', value: decodeReply(expected, reply) };
            } catch (error) {
              return binding.expiresAt <= Date.now() && !readSignal.aborted ? expired : failure(error, readSignal);
            }
          },
        } };
      } catch (error) {
        return failure(error, signal);
      }
    },
  };
}
