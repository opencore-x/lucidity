import { samePairedLanScope } from './pairedLanReads.js';
import {
  LanChallenge, LanEnrollment, LanOffer, LanPair, LanProof, LanSelfRevocation, PAIRED_LAN_CLOCK_SKEW_MS,
  PAIRED_LAN_ENROLLMENT_WINDOW_MS, PAIRED_LAN_LEASE_MS, PAIRED_LAN_RENEW_AFTER_MS, grantsLanRead, lanProofMessage, sameLanPair, sameLanRead, sameLanWrite,
} from './pairedLanEnrollment.js';
import { pairedLanControlClient, type LanControlIdentity } from './pairedLanControlClient.js';

type ClientScope = LanEnrollment['pair']['peer'];
export type LanClientSelection = Readonly<{
  /** Replaced on sign-out, computer selection, revocation and compatibility withdrawal. */
  revision: string;
  scope: ClientScope;
  generation: string;
  daemonRelease: string;
  release: string;
  read: LanOffer['read'];
  write?: LanOffer['write'];
  /** Set by a client that can use a lease for every conversation. `read` is what it gets otherwise. */
  conversations?: true;
  identity: LanControlIdentity;
}>;

type PreparedKey = Readonly<{ handle: string; publicKey: string }>;
export type InstalledLanEnrollment = { handle: string; enrollment: LanEnrollment; askedWrite?: LanOffer['write'] };

/** The platform implementation owns non-exportable keys, cert validation and
 * an atomic revision-checked install/retire policy. Only public data leaves it. */
export type PairedLanProtectedClient = {
  prepare(revision: string): Promise<PreparedKey>;
  sign(revision: string, handle: string, message: string): Promise<string>;
  load(revision: string): Promise<InstalledLanEnrollment | undefined>;
  install(revision: string, handle: string, enrollment: LanEnrollment, signal: AbortSignal): Promise<boolean>;
  discard(revision: string, handle: string): Promise<void>;
  /** Withdraw this exact denied key before waiting for revocation evidence. */
  withdraw(revision: string, handle: string): Promise<void>;
  /** Permanently revoke the pairing named in confirmed evidence. */
  revoke(revision: string, pair: LanPair): Promise<void>;
};

export async function loadLanClientPairing(apiUrl: string, identity: LanControlIdentity,
  selection: { scope: ClientScope; release: string }, signal: AbortSignal, fetcher?: typeof fetch) {
  const query = '?computer=' + encodeURIComponent(selection.scope.computerId) + '&release=' + encodeURIComponent(selection.release);
  const response = await pairedLanControlClient(apiUrl, fetcher)(identity, '/client' + query, 'GET', signal);
  if (response.status !== 200 || signal.aborted) return;
  const pair = LanPair.parse(await response.json());
  if (!signal.aborted && samePairedLanScope(pair.peer, selection.scope) && pair.clientRelease === selection.release) return pair;
}

function selected(selection: LanClientSelection, pair: LanEnrollment['pair']) {
  return samePairedLanScope(selection.scope, pair.peer) && selection.generation === pair.generation &&
    selection.release === pair.clientRelease && selection.daemonRelease === pair.daemonRelease;
}

export function pairedLanClientEnrollment(options: {
  enabled?: boolean;
  apiUrl: string;
  signal: AbortSignal;
  current(): LanClientSelection | undefined;
  protectedClient: PairedLanProtectedClient;
  fetch?: typeof fetch;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}) {
  const control = pairedLanControlClient(options.apiUrl, options.fetch);
  const store = options.protectedClient;
  const now = options.now ?? Date.now;
  const live = () => options.enabled && !options.signal.aborted ? options.current() : undefined;
  const validRevision = (selection: LanClientSelection) => {
    const current = live();
    return current?.revision === selection.revision && current.identity.credential === selection.identity.credential &&
      current.identity.installationProof === selection.identity.installationProof &&
      samePairedLanScope(current.scope, selection.scope) && current.generation === selection.generation &&
      current.release === selection.release && current.daemonRelease === selection.daemonRelease &&
      sameLanRead(current.read, selection.read) && sameLanWrite(current.write, selection.write) &&
      current.conversations === selection.conversations;
  };
  const wait = options.wait ?? ((ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  }));

  async function active(selection = live()) {
    if (!selection) return;
    const saved = await store.load(selection.revision);
    if (!saved || !validRevision(selection)) return;
    const parsed = LanEnrollment.safeParse(saved.enrollment);
    if (!parsed.success || !selected(selection, parsed.data.pair)) return;
    const { lease } = parsed.data;
    if (!grantsLanRead(selection.read, lease.read, selection.conversations) || lease.issuedAt > now() + PAIRED_LAN_CLOCK_SKEW_MS || lease.expiresAt <= now() ||
        lease.expiresAt - lease.issuedAt > PAIRED_LAN_LEASE_MS) return;
    return { handle: saved.handle, enrollment: parsed.data, ...(saved.askedWrite ? { askedWrite: saved.askedWrite } : {}) };
  }

  let running: { revision: string; controller: AbortController; task: Promise<void> } | undefined;
  /** `replace` asks for a new lease although the saved one is recent, for a grant it cannot gain. */
  function refresh(replace = false) {
    const activeSelection = live();
    if (running && activeSelection?.revision === running.revision) return running.task;
    running?.controller.abort();
    if (!activeSelection) return;
    const selection = { ...activeSelection, scope: { ...activeSelection.scope }, identity: { ...activeSelection.identity },
      read: LanOffer.shape.read.parse(activeSelection.read), write: LanOffer.shape.write.parse(activeSelection.write) };
    const { revision, identity } = selection;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, options.signal, AbortSignal.timeout(PAIRED_LAN_ENROLLMENT_WINDOW_MS)]);
    const valid = () => !signal.aborted && validRevision(selection);
    const task = (async () => {
      const saved = await active(selection);
      if (!valid()) return;
      if (saved) {
        const status = await control(identity, '/self', 'POST', signal, saved.enrollment.pair);
        if (status.status === 401 || status.status === 403) {
          try {
            await store.withdraw(revision, saved.handle);
          } finally {
            const evidence = LanSelfRevocation.safeParse(await status.json().catch(() => undefined));
            const { pair } = saved.enrollment;
            if (evidence.success && evidence.data.deviceRecord === pair.deviceRecord &&
                evidence.data.generation === pair.generation) await store.revoke(revision, pair);
          }
          return;
        }
        if (!valid()) return;
        const { issuedAt, expiresAt } = saved.enrollment.lease;
        if (status.status !== 204 || (!replace && (!selection.write || sameLanWrite(selection.write, saved.askedWrite)) &&
            now() < issuedAt + PAIRED_LAN_RENEW_AFTER_MS && expiresAt > now() + 60_000)) return;
      }
      const key = await store.prepare(revision);
      let installed = false;
      try {
        if (!valid()) return;
        const narrow = { computerId: selection.scope.computerId, release: selection.release,
          read: selection.read, publicKey: key.publicKey };
        let offer = LanOffer.parse({ ...narrow, ...(selection.write ? { write: selection.write } : {}),
          ...(selection.conversations ? { conversations: selection.conversations } : {}) });
        let response = await control(identity, '', 'POST', signal, offer);
        // A control plane from before either field refuses the whole offer.
        if (valid() && response.status === 400 && (offer.write || offer.conversations)) {
          offer = narrow;
          response = await control(identity, '', 'POST', signal, offer);
        }
        if (!valid() || response.status !== 201) return;
        const challenge = LanChallenge.parse(await response.json());
        if (!valid() || !selected(selection, challenge.pair) || challenge.offer.computerId !== offer.computerId ||
            challenge.offer.release !== offer.release || !sameLanRead(challenge.offer.read, offer.read) ||
            (challenge.offer.write && (!challenge.controllerDeviceId || !sameLanWrite(challenge.offer.write, offer.write))) ||
            (challenge.offer.conversations && !offer.conversations) ||
            challenge.offer.publicKey !== key.publicKey || challenge.issuedAt > now() + PAIRED_LAN_CLOCK_SKEW_MS ||
            challenge.deadline <= now() || challenge.deadline - challenge.issuedAt !== PAIRED_LAN_ENROLLMENT_WINDOW_MS) return;
        const proof = LanProof.parse({ signature: await store.sign(revision, key.handle, lanProofMessage(challenge)) });
        if (!valid()) return;
        const path = '/requests/' + challenge.id;
        const uploaded = await control(identity, path + '/proof', 'PUT', signal, proof);
        if (!valid() || uploaded.status !== 204) return;
        while (valid() && challenge.deadline > now()) {
          const result = await control(identity, path, 'GET', signal);
          if (!valid()) return;
          if (result.status === 200) {
            const enrollment = LanEnrollment.parse(await result.json());
            const { lease } = enrollment;
            if (valid() && sameLanPair(enrollment.pair, challenge.pair) && lease.id === challenge.id &&
                grantsLanRead(selection.read, lease.read, challenge.offer.conversations) &&
                (!lease.write || sameLanWrite(lease.write, challenge.offer.write)) &&
                lease.issuedAt === challenge.issuedAt &&
                lease.expiresAt <= challenge.issuedAt + PAIRED_LAN_LEASE_MS && lease.expiresAt > now()) {
              installed = await store.install(revision, key.handle, enrollment, signal);
            }
            return;
          }
          if (result.status !== 204) return;
          await wait(2000, signal);
        }
      } finally {
        if (!installed) await store.discard(revision, key.handle);
      }
    })().finally(() => { if (running?.task === task) running = undefined; });
    running = { revision, controller, task };
    return task;
  }
  return { active, refresh, cancel: () => running?.controller.abort() };
}
