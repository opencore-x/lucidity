import { unwatchFile, watchFile } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { COMPUTER_INSTALLATION_PROOF_FILE } from '@lucidity/shared/device-proof-file';
import { isPairedLanAddress } from '@lucidity/shared/paired-lan-reads';
import type { DirectWriteDoor } from '../room/directWriteDoor.js';
import { OfflineReadDenied, type OfflineConversationSource, type ScopedComputerReads } from '../scopedReads.js';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import { publishWithDnsSd, type LanPublisher } from './discovery.js';
import { loadLanHostPairing, startPairedLanEnrollment } from './enrollment.js';
import { lanIdentityBinding, openLanIdentity } from './identity.js';
import { authorizeLanRead, type LanHost } from './policy.js';

const tickMs = 5_000;
const pairingPollMs = 15_000;

type Installation = Readonly<{
  apiKey: string; apiUrl: string; computerId: string; version: string; protocol: number; installationProof?: string;
}>;
type Selection = NonNullable<Awaited<ReturnType<typeof loadLanHostPairing>>>;

/** Wired and Wi-Fi adapters only. VPN, VM and container interfaces are not the local network. */
export function lanInterfaceAddress(interfaces = networkInterfaces()) {
  return Object.keys(interfaces).filter(name => /^en\d+$/.test(name))
    .sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))
    .flatMap(name => interfaces[name] ?? [])
    .find(entry => entry.family === 'IPv4' && !entry.internal && isPairedLanAddress(entry.address) &&
      !entry.address.startsWith('127.') && !entry.address.startsWith('169.254.'))?.address;
}

/** Owns the installed LAN host. It listens only while this Mac's pairing is confirmed
 * and the relay has not refused this build; a relay outage alone changes nothing. */
export async function startPairedLanOwner(options: {
  enabled: boolean;
  root: string;
  installed?: Installation;
  sources: Pick<ConstructorParameters<typeof ScopedComputerReads>[0], 'config' | 'history'>;
  allowInPlace(): boolean;
  /** Passed only when Wi-Fi may read every current conversation. */
  conversations?: Pick<OfflineConversationSource, 'list' | 'find'>;
  /** The shared door, passed only when Wi-Fi sending is switched on. */
  writes?: DirectWriteDoor;
  signal: AbortSignal;
  onError(error: unknown): void;
  fetch?: typeof fetch;
  now?: () => number;
  address?: () => string | undefined;
  publish?: LanPublisher;
}) {
  const { enabled, root, installed, signal, onError } = options;
  if (!enabled || process.platform !== 'darwin' || signal.aborted || !installed ||
      !/^luc_pc_[a-f0-9]{64}$/.test(installed.apiKey) || !installed.computerId ||
      !/^[a-f0-9]{64}$/.test(installed.installationProof ?? '')) return;
  const installationProof = installed.installationProof!;
  const identityOf = { credential: installed.apiKey, installationProof };
  const files = ['config.json', 'computer-id', COMPUTER_INSTALLATION_PROOF_FILE].map(name => join(root, name));
  await assertPrivateControlPath(root, true, true);
  if (signal.aborted) return;

  /** False after sign-out or a new pairing, and whenever that cannot be verified. */
  async function paired() {
    try {
      await Promise.all(files.map(file => assertPrivateControlPath(file, false)));
      const [config, computer, proof] = await Promise.all(files.map(file => readFile(file, 'utf8')));
      const saved = JSON.parse(config!);
      return saved?.apiUrl === installed!.apiUrl && saved.apiKey === installed!.apiKey &&
        computer!.trim() === installed!.computerId && proof!.trim() === installationProof;
    } catch { return false; }
  }

  type Session = { key: string; controller: AbortController; close(): Promise<void> };
  let session: Session | undefined;
  let selection: Selection | undefined;
  let checkedAt = -Infinity;
  let compatible = false;
  let closed = false;
  let queue = Promise.resolve();

  async function stop() {
    const stopping = session;
    session = undefined;
    await stopping?.close();
  }

  async function open(host: Selection, address: string, key: string): Promise<Session | undefined> {
    const identity = await openLanIdentity(root, lanIdentityBinding([installed!.apiUrl, installed!.apiKey,
      installed!.computerId, installationProof, host.accountId, host.generation]), options.now?.());
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    const lanHost: LanHost = { ...host, protocol: installed!.protocol, daemonRelease: installed!.version };
    const runtime = () => compatible && !closed && !active.aborted ? { ...lanHost,
      endpoint: { hostname: identity.hostname, port: identity.port, serviceName: identity.serviceName },
      serverCertificate: identity.serverCertificate, revision: identity.serverCertificate + address } : undefined;
    let service: Awaited<ReturnType<typeof startPairedLanEnrollment>>;
    let publication: ReturnType<LanPublisher> | undefined;
    let listener: { close(): Promise<void> } | undefined;
    const close = async () => {
      publication?.close();
      controller.abort();
      await listener?.close();
      await service?.close();
    };
    try {
      service = await startPairedLanEnrollment({ enabled: true, apiUrl: installed!.apiUrl, signal: active,
        fetch: options.fetch, now: options.now, directory: identity.directory, issuer: identity.issuer,
        writes: options.writes,
        conversations: options.conversations,
        identity: () => runtime() ? identityOf : undefined, current: runtime,
        authorize: (pair, read) => authorizeLanRead(lanHost, options.allowInPlace(), pair, read,
          (options.now ?? Date.now)()) });
      listener = await service?.startReads({ enabled: true, address, port: identity.port, identity: identity.tls,
        sources: { config: options.sources.config, history: scope => {
          if (!scope.workerId && !options.allowInPlace()) throw new OfflineReadDenied();
          return options.sources.history(scope);
        } } });
      if (!listener || active.aborted) { await close(); return; }
      const opened: Session = { key, controller, close };
      // A lost publication closes the listener; the next tick starts both again.
      publication = (options.publish ?? publishWithDnsSd)({ serviceName: identity.serviceName,
        hostname: identity.hostname, port: identity.port, address },
      () => { void enqueue(async () => { if (session === opened) await stop(); }); });
      return opened;
    } catch (error) {
      await close();
      throw error;
    }
  }

  async function reconcile() {
    if (closed || !compatible || !await paired()) return stop();
    if (performance.now() - checkedAt >= pairingPollMs) {
      try {
        const next = await loadLanHostPairing(installed!.apiUrl, identityOf,
          AbortSignal.any([signal, AbortSignal.timeout(10_000)]), options.fetch);
        checkedAt = performance.now();
        selection = next?.computerId === installed!.computerId ? next : undefined;
      } catch { /* Offline or a failing server: the last confirmed pairing stands, and leases still expire. */ }
    }
    const address = (options.address ?? lanInterfaceAddress)();
    if (!selection || !address || !compatible || closed) return stop();
    const key = [selection.accountId, selection.generation, address].join('\n');
    if (session?.key === key && !session.controller.signal.aborted) return;
    await stop();
    session = await open(selection, address, key);
  }

  function enqueue(task: () => Promise<void> = reconcile) {
    queue = queue.then(task).catch(onError);
    return queue;
  }

  function withdraw() {
    session?.controller.abort();
    checkedAt = -Infinity;
  }
  // Saved settings rewrite config.json too, so only a lost pairing withdraws access.
  const changed = () => { void paired().then(ok => { if (!ok) withdraw(); return enqueue(); }); };
  const timer = setInterval(() => void enqueue(), tickMs);
  timer.unref();
  for (const file of files) watchFile(file, { interval: 1000, persistent: false }, changed);
  function close() {
    if (!closed) {
      closed = true;
      clearInterval(timer);
      signal.removeEventListener('abort', aborted);
      for (const file of files) unwatchFile(file, changed);
      session?.controller.abort();
      void enqueue(stop);
    }
    return queue;
  }
  function aborted() { void close(); }
  signal.addEventListener('abort', aborted, { once: true });

  return {
    /** Readiness is the only evidence of compatibility; going offline keeps what was verified. */
    setRelayAvailable(ready: boolean) {
      if (!ready || closed) return;
      compatible = true;
      void enqueue();
    },
    relayDenied() {
      compatible = false;
      withdraw();
      void enqueue(stop);
    },
    refresh: () => { checkedAt = -Infinity; return enqueue(); },
    close,
  };
}
