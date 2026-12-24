import { request } from 'node:http';
import { isAbsolute } from 'node:path';
import {
  ConfigResponseSchema, WorkspaceSnapshotSchema, parseDiscoveryReply,
  type ConfigResponse, type WorkspaceDiscoveryPage, type WorkspaceDiscoveryReply,
} from '@lucidity/shared';
import { z } from 'zod';

export type HostReadRequest = { id: string } & (
  { kind: 'getConfig' } |
  { kind: 'workspaces'; command: { action: 'history'; repoId: string; revision: string } &
    ({ checkout: true } | { workerId: string }) } |
  { kind: 'discoverWorkspaces'; page?: WorkspaceDiscoveryPage }
);
const historyResponse = z.strictObject({ kind: z.literal('workspaces'), requestId: z.uuidv7(),
  snapshot: WorkspaceSnapshotSchema.pick({ workers: true, checkout: true, runs: true, legacyMessages: true, continuationProvider: true, nextBefore: true }).strict(),
});
type Response = ConfigResponse | z.infer<typeof historyResponse> | WorkspaceDiscoveryReply;
type Result<T> = { status: 'ready'; computerId: string; response: T } |
  { status: 'unavailable' } | { status: 'denied' };
export type HostReadResult = Result<Response>;

const peerSchema = z.strictObject({ accountId: z.string().min(1).max(256), deviceId: z.string().min(1).max(256),
  computerId: z.string().min(1).max(256), protocol: z.number().int().positive() });
export const hostReadCredentialSchema = z.strictObject({
  peer: peerSchema,
  token: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.number().int().positive(),
});
export type HostReadCredential = z.infer<typeof hostReadCredentialSchema>;
type Target = { socketPath: string; credential: HostReadCredential };

const verification = hostReadCredentialSchema.omit({ token: true });
function exchange<T, F = never>(target: { socketPath: string; token: string; computerId: string },
  path: '/read' | '/verify', body: HostReadRequest | undefined, signal: AbortSignal,
  parse: (payload: unknown) => T, forbidden?: F): Promise<Result<T> | F> {
  return new Promise(resolve => {
    const json = body === undefined ? '' : JSON.stringify(body);
    let received = false;
    const req = request({
      socketPath: target.socketPath, path, method: 'POST', agent: false, signal,
      headers: { authorization: `Bearer ${target.token}`, 'content-type': 'application/json',
        'content-length': Buffer.byteLength(json) },
    }, res => {
      received = true;
      if (res.statusCode !== 200) {
        resolve(res.statusCode === 403 && forbidden !== undefined ? forbidden : { status: 'denied' });
        res.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', () => resolve({ status: 'denied' }));
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) {
          resolve({ status: 'denied' });
          res.destroy();
        } else chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          const payload: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const response = parse(payload);
          resolve({ status: 'ready', computerId: target.computerId, response });
        } catch { resolve({ status: 'denied' }); }
      });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      const unavailable = !received && !signal.aborted && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED');
      resolve({ status: unavailable ? 'unavailable' : 'denied' });
    });
    req.end(json);
  });
}

/** Enrollment only. A 403 is reported apart from other refusals because the daemon also answers
 * 403 for a bearer it has not activated yet. Every other failure is a plain denial. */
export async function verifyOfferedHostRead(socketPath: string, token: string, computerId: string, signal: AbortSignal) {
  if (!isAbsolute(socketPath) || Buffer.byteLength(socketPath) >= 104 || !hostReadCredentialSchema.shape.token.safeParse(token).success)
    return { status: 'denied' } as const;
  return exchange({ socketPath, token, computerId }, '/verify', undefined, signal, payload => verification.parse(payload),
    { status: 'forbidden' } as const);
}

function socketTarget({ socketPath, credential }: Target) {
  return { socketPath, token: credential.token, computerId: credential.peer.computerId };
}

/** Desktop main only. Provision must validate the owner-private socket location
 * and match the credential to the current account, device, computer and release.
 * isCurrent must reject a target from a previous lifecycle, even after a round trip.
 */
export class HostReadClient {
  constructor(private readonly options: {
    target(signal: AbortSignal): Promise<Target | undefined>;
    isCurrent(target: Target): boolean;
    now?: () => number;
  }) {}

  read(body: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> {
    return this.send(signal, (target, budget) => exchange(socketTarget(target), '/read', body, budget, payload => {
      const response = body.kind === 'getConfig' ? ConfigResponseSchema.parse(payload) :
        body.kind === 'workspaces' ? historyResponse.parse(payload) : parseDiscoveryReply(payload, body.id, body.page);
      if (response?.requestId !== body.id) throw Error('Unexpected host read response.');
      return response;
    }));
  }

  verify(signal: AbortSignal) {
    return this.send(signal, (target, budget) => exchange(socketTarget(target), '/verify', undefined, budget, payload => {
      const verified = verification.parse(payload);
      const { peer, expiresAt } = target.credential;
      if (peer.accountId !== verified.peer.accountId || peer.computerId !== verified.peer.computerId ||
          peer.deviceId !== verified.peer.deviceId || peer.protocol !== verified.peer.protocol ||
          expiresAt !== verified.expiresAt) throw Error('The host read grant changed.');
      return verified;
    }));
  }

  private async send<T>(signal: AbortSignal, request: (target: Target, signal: AbortSignal) => Promise<Result<T>>): Promise<Result<T>> {
    if (signal.aborted) return { status: 'denied' };
    const budget = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    const current = (target: Target) => !budget.aborted && this.options.isCurrent(target) &&
      target.credential.expiresAt > (this.options.now ?? Date.now)();
    try {
      const target = await this.options.target(budget);
      if (budget.aborted) return { status: 'denied' };
      if (!target) return { status: 'unavailable' };
      if (!current(target) || !isAbsolute(target.socketPath) || Buffer.byteLength(target.socketPath) >= 104 ||
          !hostReadCredentialSchema.safeParse(target.credential).success) return { status: 'denied' };
      const result = await request(target, budget);
      return current(target) ? result : { status: 'denied' };
    } catch { return { status: 'denied' }; }
  }
}
