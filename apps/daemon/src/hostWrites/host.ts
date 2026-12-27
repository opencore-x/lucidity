import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  DIRECT_SEND_LIMIT, HOST_WRITE_CONTROL_PATH, HostWriteEvidenceSchema, HostWriteSendSchema, HostWriteWorktreeSchema,
  type HostWriteEvidence,
} from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { privateDirectory } from '../hostReads/grants.js';
import { listenPrivately, reply, requestBody } from '../hostReads/ipc.js';
import { installationMatches } from '../hostReads/lifecycle.js';
import { hostReadLocalBinding, RelayHostReadEnrollment, type HostReadInstallation } from '../hostReads/relayEnrollment.js';
import { OfflineReadDenied } from '../scopedReads.js';
import type { DirectGrant, DirectWriteDoor } from '../room/directWriteDoor.js';
import { HostWriteGrants, type HostWriteGrant } from './grants.js';

const defaultPollMs = 15_000;
// The body is a JSON string inside JSON, so leave room for its escaping.
const sendLimit = DIRECT_SEND_LIMIT + 1024 * 1024;

const direct = (grant: HostWriteGrant): DirectGrant => ({ accountId: grant.accountId, computerId: grant.computerId,
  deviceId: grant.controllerDeviceId, protocol: grant.protocol, version: grant.version,
  pairingGeneration: grant.pairedAt, controllerGeneration: grant.controllerGeneration,
  expiresAt: grant.grantExpiresAt, worktrees: grant.worktrees });

/** The same-Mac transport: a private socket in front of the direct write door. It holds the grant,
 * and the door decides whether a message may be written. */
export async function startDaemonHostWrites(options: {
  enabled: boolean;
  root: string;
  installed?: HostReadInstallation;
  door: DirectWriteDoor;
  signal: AbortSignal;
  fetch?: typeof fetch;
  now?: () => number;
  pollMs?: number;
  onError(error: unknown): void;
}) {
  const { enabled, root, installed, door, signal, onError, pollMs = defaultPollMs } = options;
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

  const grants = new HostWriteGrants({ local: () => installation() ? binding : undefined,
    holder: () => door.holder(), now: options.now });
  const directory = join(root, 'offline-writes');
  await privateDirectory(directory);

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
    if (!grants.find(token)) throw new OfflineReadDenied();
    const grant = () => {
      const found = grants.find(token);
      return found && direct(found);
    };
    if (req.url === '/verify') {
      const worktree = HostWriteWorktreeSchema.safeParse(body);
      const current = grant();
      const access = worktree.success ? door.access(current, worktree.data) : 'refused';
      if (access === 'refused') throw new OfflineReadDenied();
      // Nothing has been judged yet, so Desktop keeps the message for later rather than failing it.
      if (access === 'unknown') reply(res, 503);
      else reply(res, 200, { peer: { accountId: current!.accountId, computerId: current!.computerId,
        deviceId: current!.deviceId, protocol: current!.protocol }, expiresAt: current!.expiresAt });
      return;
    }
    const message = HostWriteSendSchema.safeParse(body);
    if (!message.success) throw new OfflineReadDenied();
    reply(res, 200, await door[req.url === '/send' ? 'send' : 'receipt']('same-host', grant, message.data));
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
