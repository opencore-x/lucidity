import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  HOST_WRITE_CONTROL_PATH, HostWriteEvidenceSchema, HostWriteSendSchema, HostWriteWorktreeSchema,
  type CodeSendReply, type CodeSendRoute, type HostWriteEvidence,
} from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { privateDirectory } from '../hostReads/grants.js';
import { listenPrivately, reply, requestBody } from '../hostReads/ipc.js';
import { installationMatches } from '../hostReads/lifecycle.js';
import { hostReadLocalBinding, RelayHostReadEnrollment, type HostReadInstallation } from '../hostReads/relayEnrollment.js';
import { OfflineReadDenied } from '../scopedReads.js';
import type { CodeWriteAuthority } from '../room/codeWriteSessions.js';
import type { CodeHolder } from '../room/relayCodeController.js';
import { HostWriteGrants, type HostWriteGrant } from './grants.js';

const defaultPollMs = 15_000;
// The body is a JSON string inside JSON, and up to 65,536 characters of any width.
const sendLimit = 256 * 1024;
const unavailable = { state: 'unavailable' } as const;

export type HostWriteController = {
  readonly fence: string;
  readonly relayReachable: boolean;
  holder(): CodeHolder | undefined;
  route(kind: CodeSendRoute['kind'], sessionId: string): CodeSendRoute;
};

const peer = (grant: HostWriteGrant) => ({ accountId: grant.accountId, computerId: grant.computerId,
  deviceId: grant.controllerDeviceId, protocol: grant.protocol });

/** Same-Mac sends for the moments the relay cannot take them. While the daemon has a relay
 * socket, the relay is the only writer and this endpoint admits nothing. */
export async function startDaemonHostWrites(options: {
  enabled: boolean;
  root: string;
  installed?: HostReadInstallation;
  /** False while the daemon is draining for an update or a restart. */
  accepting(): boolean;
  signal: AbortSignal;
  fetch?: typeof fetch;
  now?: () => number;
  pollMs?: number;
  onError(error: unknown): void;
}) {
  const { enabled, root, installed, signal, onError, pollMs = defaultPollMs } = options;
  if (!enabled || process.platform !== 'darwin' || signal.aborted || !installed ||
      !/^luc_pc_[a-f0-9]{64}$/.test(installed.apiKey) ||
      !/^[a-f0-9]{64}$/.test(installed.installationProof ?? '')) return;
  const binding = hostReadLocalBinding(installed);
  if (!binding) return;
  const matches = installationMatches(root, installed, COMPUTER_INSTALLATION_PROOF_FILE);
  let closed = false, pairingLost = false, online = false;
  // Read on every use, so unpairing or re-pairing this Mac ends the grant at once.
  const installation = () => {
    pairingLost ||= !matches();
    return closed || pairingLost ? undefined : installed;
  };
  if (!installation()) return;

  let controller: HostWriteController | undefined;
  const grants = new HostWriteGrants({ local: () => installation() ? binding : undefined,
    holder: () => controller?.holder(), now: options.now });
  const directory = join(root, 'offline-writes');
  await privateDirectory(directory);

  /** One authenticated request is one channel. Its ID never comes from the request. */
  const channels = new Map<string, string>();
  const authority: CodeWriteAuthority = {
    pairedChannel(route, sessionId) {
      const grant = route === 'same-host' ? grants.find(channels.get(sessionId)) : undefined;
      if (grant) return { route, sessionId, pairingGeneration: grant.pairedAt, peer: peer(grant),
        runtimeVersion: grant.version, expiresAt: grant.grantExpiresAt };
    },
    writeGrant(route, sessionId) {
      const channel = this.pairedChannel(route, sessionId);
      const grant = channel && grants.find(channels.get(sessionId));
      if (!channel || !grant || !controller) return;
      return { ...channel, scope: 'code:write', worktrees: grant.worktrees,
        controllerGeneration: controller.holder()?.generation === grant.controllerGeneration ? controller.fence : '' };
    },
  };

  const server = createServer({ requestTimeout: 5000, headersTimeout: 3000, keepAliveTimeout: 1000 }, (req, res) => {
    void serve(req, res).catch(error => reply(res, error instanceof OfflineReadDenied ? 403 : 500));
  });
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (req.method !== 'POST' || req.headers.origin !== undefined || !grants.find(token)) throw new OfflineReadDenied();
    if (req.url === '/revoke') {
      grants.end(token);
      reply(res, 204);
      return;
    }
    if (req.url !== '/verify' && req.url !== '/send' && req.url !== '/receipt') throw new OfflineReadDenied();
    const body = await requestBody(req, sendLimit);
    const grant = grants.find(token);
    if (!grant) throw new OfflineReadDenied();
    // Nothing has been judged yet, so Desktop keeps the message for later rather than failing it.
    if (!controller || controller.relayReachable || !options.accepting()) {
      reply(res, req.url === '/verify' ? 503 : 200, req.url === '/verify' ? undefined : unavailable);
      return;
    }
    if (req.url === '/verify') {
      const worktree = HostWriteWorktreeSchema.safeParse(body);
      const holder = controller.holder();
      if (!worktree.success || holder?.deviceId !== grant.controllerDeviceId ||
          holder.generation !== grant.controllerGeneration ||
          !grant.worktrees.some(item => item.repoId === worktree.data.repoId && item.workerId === worktree.data.workerId))
        throw new OfflineReadDenied();
      reply(res, 200, { peer: peer(grant), expiresAt: grant.grantExpiresAt });
      return;
    }
    const message = HostWriteSendSchema.safeParse(body);
    if (!message.success) throw new OfflineReadDenied();
    const channel = randomUUID();
    channels.set(channel, token!);
    let result: CodeSendReply;
    try {
      const route = controller.route('same-host', channel);
      result = await route[req.url === '/send' ? 'send' : 'receipt']({ ...message.data, scope: peer(grant) });
    } finally { channels.delete(channel); }
    // The relay can come back while the gate is judging, which retires this route. Nothing was
    // refused, so Desktop checks the receipt over the relay instead.
    if (controller.relayReachable && result.state !== 'receipt') result = unavailable;
    reply(res, 200, result);
  }
  const listener = await listenPrivately(directory, server);

  // The poller's scope is a read setting. A write grant takes its worktrees from the offer.
  const enrollment = new RelayHostReadEnrollment<HostWriteEvidence>({ grants, installation,
    scope: () => ({ conversations: true }), fetch: options.fetch,
    control: { path: HOST_WRITE_CONTROL_PATH, evidence: HostWriteEvidenceSchema } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refresh: Promise<unknown> | undefined;
  let attempt: AbortController | undefined;
  let nextPoll = 0;
  const cancelPoll = () => {
    clearTimeout(timer);
    timer = undefined;
    attempt?.abort();
  };
  function schedule() {
    if (closed || !online || timer || refresh || pairingLost) return;
    timer = setTimeout(() => {
      timer = undefined;
      attempt = new AbortController();
      nextPoll = performance.now() + pollMs;
      refresh = enrollment.refresh(attempt.signal).catch(onError).finally(() => {
        refresh = undefined;
        attempt = undefined;
        schedule();
      });
    }, Math.max(0, nextPoll - performance.now()));
    timer.unref();
  }
  let closing: Promise<void> | undefined;
  function close() {
    if (!closing) {
      closed = true;
      cancelPoll();
      void grants.revoke();
      signal.removeEventListener('abort', aborted);
      closing = Promise.all([listener.close().catch(onError), refresh]).then(() => undefined);
    }
    return closing;
  }
  function aborted() { void close().catch(onError); }
  signal.addEventListener('abort', aborted, { once: true });
  if (signal.aborted) await close();

  return {
    socketPath: listener.socketPath,
    authority,
    attach(next: HostWriteController | undefined) { controller = next; },
    setRelayAvailable(ready: boolean) {
      if (closed) return;
      online = ready;
      if (ready) schedule();
      else cancelPoll();
    },
    /** The relay refused this computer. */
    relayDenied() {
      online = false;
      cancelPoll();
      void grants.revoke();
    },
    close,
  };
}
