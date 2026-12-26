import { closeSync, constants, fstatSync, openSync, readFileSync, unwatchFile, watchFile } from 'node:fs';
import { join } from 'node:path';
import { SAME_HOST_OFFLINE_READ_MS } from '@lucidity/shared';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { ScopedComputerReads } from '../scopedReads.js';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import { HostReadGrants, type HostReadScope } from './grants.js';
import { startHostReadIpc } from './ipc.js';
import { hostReadLocalBinding, RelayHostReadEnrollment, type HostReadInstallation } from './relayEnrollment.js';

const pollMs = 15_000;

function privateText(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 ||
        (info.mode & 0o077) !== 0 || info.size > limit) throw Error('Untrusted host read identity file.');
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

/** Whether the saved pairing on disk is still the one this daemon started with. */
export function installationMatches(root: string, installed: HostReadInstallation, proofFile: string) {
  return () => {
    try {
      const saved = JSON.parse(privateText(join(root, 'config.json'), 1024 * 1024));
      return saved?.apiUrl === installed.apiUrl && saved.apiKey === installed.apiKey &&
        privateText(join(root, 'computer-id'), 128).trim() === installed.computerId &&
        privateText(join(root, proofFile), 128).trim() === installed.installationProof;
    } catch { return false; }
  };
}

export async function startDaemonHostReads(options: {
  enabled: boolean;
  root: string;
  installed?: HostReadInstallation;
  sources: Pick<ConstructorParameters<typeof ScopedComputerReads>[0], 'config' | 'history' | 'conversations'>;
  signal: AbortSignal;
  fetch?: typeof fetch;
  now?: () => number;
  onError(error: unknown): void;
}) {
  const { enabled, root, installed, signal, onError } = options;
  if (!enabled || process.platform !== 'darwin' || signal.aborted || !installed ||
      !/^luc_pc_[a-f0-9]{64}$/.test(installed.apiKey) ||
      !/^[a-f0-9]{64}$/.test(installed.installationProof ?? '')) return;
  const binding = hostReadLocalBinding(installed);
  if (!binding) return;
  const scope: HostReadScope = { settings: true, conversations: true };
  const config = join(root, 'config.json'), computer = join(root, 'computer-id');
  const proof = join(root, COMPUTER_INSTALLATION_PROOF_FILE);
  const files = [config, computer, proof];
  await assertPrivateControlPath(root, true, true);
  await Promise.all(files.map(file => assertPrivateControlPath(file, false)));
  const matchesInstallation = installationMatches(root, installed, COMPUTER_INSTALLATION_PROOF_FILE);
  if (!matchesInstallation() || signal.aborted) return;

  let blocked = false, pairingLost = false, closed = false, online = false;
  const installation = () => !blocked && !pairingLost && matchesInstallation() ? installed : undefined;
  const grants = await HostReadGrants.open({ root, currentBinding: () => undefined,
    local: () => installation() ? binding : undefined, allowed: () => scope, now: options.now });
  if (signal.aborted) return;
  const reads = new ScopedComputerReads({ ...options.sources, authority: () => grants.relayAuthority(), now: options.now,
    maxLeaseMs: SAME_HOST_OFFLINE_READ_MS });
  const ipc = await startHostReadIpc(grants, reads, signal);
  const enrollment = new RelayHostReadEnrollment({ grants, installation, scope: () => scope, fetch: options.fetch });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let refresh: Promise<unknown> | undefined;
  let attempt: AbortController | undefined;
  let nextPoll = 0;
  let revoking: Promise<unknown> | undefined;
  let stopping: Promise<void> | undefined;
  const cancelPoll = () => {
    clearTimeout(timer);
    timer = undefined;
    attempt?.abort();
  };
  function schedule() {
    if (closed || !online || timer || refresh || revoking || pairingLost) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!matchesInstallation()) { pairingChanged(); return; }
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

  function invalidate() {
    online = false;
    blocked = true;
    cancelPoll();
    if (!revoking) revoking = grants.revoke().catch(onError).finally(() => {
      revoking = undefined;
      if (online && !pairingLost) blocked = false;
      schedule();
    });
  }

  function retireChangedInstallation() {
    if (pairingLost || matchesInstallation()) return false;
    pairingLost = true;
    invalidate();
    return true;
  }

  function pairingChanged() {
    // A new installation must start its own endpoint under the daemon lease.
    if (!closed && retireChangedInstallation()) void close().catch(onError);
  }

  function close() {
    if (stopping) return stopping;
    closed = true;
    if (!retireChangedInstallation()) cancelPoll();
    signal.removeEventListener('abort', aborted);
    for (const file of files) unwatchFile(file, pairingChanged);
    stopping = Promise.all([ipc.close().catch(onError), refresh, revoking]).then(async () => {
      await grants.drain();
      // The saved pairing can change while the cancelled request or a write drains.
      if (retireChangedInstallation()) await grants.drain();
    });
    return stopping;
  }
  function aborted() { void close().catch(onError); }
  try {
    for (const file of files) watchFile(file, { interval: 1000, persistent: false }, pairingChanged);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) await close();
    else pairingChanged();
  } catch (error) {
    await close();
    throw error;
  }

  return {
    setRelayAvailable(ready: boolean) {
      if (closed || pairingLost) return;
      online = ready;
      if (!online) cancelPoll();
      else {
        if (!revoking) blocked = false;
        schedule();
      }
    },
    relayDenied() { if (!closed) invalidate(); },
    close,
  };
}
