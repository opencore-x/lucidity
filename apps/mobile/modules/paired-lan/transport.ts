import {
  isPairedLanAddress, PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES, pairedLanTarget,
  PairedLanReadError, throwIfLanReadAborted,
} from '@lucidity/shared/paired-lan-reads';
import type { CodeReadScope } from '@lucidity/shared';
import { PAIRED_LAN_WRITE_BYTES } from '@lucidity/shared/paired-lan-writes';
import { utf8ToBytes } from '@noble/hashes/utils';
import type { PairedLanKeys } from '../../lib/pairedLanEnrollmentOwner';
import type { MobileLanOwner } from '../../lib/mobileLanReads';
import { appliedLanGrant } from '../../lib/pairedLanGrant';
import { MobileLanKeyUnavailable, MobileLanPermissionDenied, MobileLanSelectionChanged,
  type MobileLanEnrollment, type MobileLanTransport } from '../../lib/pairedLanReadRoute';

export interface PairedLanNative {
  resolve(id: string, handle: string, hostname: string): Promise<string[]>;
  post(id: string, handle: string, hostname: string, port: number, address: string, body: string, budget: number):
    Promise<{ status: number; body: string }>;
  cancel(id: string): void | Promise<void>;
  supportsWrites?(): boolean;
}

export interface PairedLanSelectionNative extends PairedLanNative {
  select(account: string, device: string, computer: string, protocol: number): Promise<MobileLanEnrollment>;
  addListener(event: 'onSelectionChanged', listener: () => void): { remove(): void };
}

export function eligiblePairedLanOwner(
  enabled: boolean,
  platform: string,
  version: number | string,
  loadNative: () => PairedLanSelectionNative | null,
): MobileLanOwner | undefined {
  if (!supportsPairedLan(enabled, platform, version)) return;
  const native = loadNative();
  if (typeof native?.select === 'function') return pairedLanOwner(native);
}

export function eligiblePairedLanKeys(
  enabled: boolean,
  platform: string,
  version: number | string,
  loadNative: () => PairedLanKeys | null,
): PairedLanKeys | undefined {
  if (!supportsPairedLan(enabled, platform, version)) return;
  const native = loadNative();
  const operations = ['prepareIdentity', 'signIdentity', 'installIdentity', 'matchesIdentity',
    'discardIdentity', 'applyEnrollment', 'withdrawEnrollment'] as const;
  if (native && operations.every(operation => typeof native[operation] === 'function')) return native;
}

function supportsPairedLan(enabled: boolean, platform: string, version: number | string) {
  // Android discovery uses the API 34 NSD service-info callbacks.
  return enabled && (platform === 'ios' || (platform === 'android' && typeof version === 'number' &&
    Number.isInteger(version) && version >= 34));
}

export function pairedLanOwner(native: PairedLanSelectionNative,
  granted: MobileLanOwner['granted'] = appliedLanGrant.get): MobileLanOwner {
  return {
    granted,
    replacement: appliedLanGrant.replacement,
    async select(scope: CodeReadScope, signal) {
      const enrollment = await runNative(native, signal, () =>
        native.select(scope.accountId, scope.deviceId, scope.computerId, scope.protocol));
      const target = pairedLanTarget(enrollment);
      const handle = enrollment.identityHandle;
      const transport = typeof handle === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(handle) &&
        bindPairedLanNative(native, handle);
      if (!transport) throw new PairedLanReadError('denied');
      return { enrollment: { ...target, identityHandle: handle }, transport };
    },
    subscribe(invalidate) {
      const subscription = native.addListener('onSelectionChanged', invalidate);
      return () => subscription.remove();
    },
  };
}

let nextRequestId = 0;

async function runNative<T>(native: PairedLanNative, signal: AbortSignal, start: (id: string) => Promise<T>): Promise<T> {
  throwIfLanReadAborted(signal);
  const id = String(++nextRequestId);
  let abort!: () => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    abort = () => {
      reject(signal.reason ?? new Error('Paired LAN request cancelled.'));
      void Promise.resolve().then(() => native.cancel(id)).catch(() => {});
    };
  });
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await Promise.race([start(id), stopped]);
    throwIfLanReadAborted(signal);
    return result;
  } catch (error) {
    throwIfLanReadAborted(signal);
    const code = (error as { code?: string } | null)?.code;
    if (code === 'LAN_PERMISSION_DENIED') throw new MobileLanPermissionDenied();
    if (code === 'LAN_KEY_UNAVAILABLE') throw new MobileLanKeyUnavailable();
    if (code === 'LAN_SELECTION_CHANGED') throw new MobileLanSelectionChanged();
    if (code === 'LAN_UNREACHABLE') throw new PairedLanReadError('unreachable');
    if (code === 'LAN_DENIED') throw new PairedLanReadError('denied');
    throw new PairedLanReadError('failed');
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** Bind the bridge to a native enrollment handle before any discovery. */
export function bindPairedLanNative(native: PairedLanNative | null, identityHandle: string): MobileLanTransport | undefined {
  if (!native || !identityHandle) return;
  const post = (limit: number): MobileLanTransport['post'] => async (handle, { hostname, port, address }, body, signal, budget) => {
    const target = pairedLanTarget({ hostname, port });
    if (handle !== identityHandle || !isPairedLanAddress(address) || !Number.isInteger(budget) || budget < 1 || budget > 800 ||
        !body.length || (limit === PAIRED_LAN_WRITE_BYTES ? utf8ToBytes(body).length : body.length) > limit)
      throw new PairedLanReadError('denied');
    const reply = await runNative(native, signal, id => native.post(id, handle, target.hostname, target.port, address, body, budget));
    if (!Number.isInteger(reply.status) || reply.status < 100 || reply.status > 599 ||
        typeof reply.body !== 'string' || reply.body.length > PAIRED_LAN_REPLY_BYTES) throw new PairedLanReadError('failed');
    return reply;
  };
  return {
    async resolveLocal(hostname, signal) {
      const canonical = pairedLanTarget({ hostname, port: 1 }).hostname;
      return runNative(native, signal, id => native.resolve(id, identityHandle, canonical));
    },
    post: post(PAIRED_LAN_REQUEST_BYTES),
    ...(native.supportsWrites?.() ? { postWrite: post(PAIRED_LAN_WRITE_BYTES) } : {}),
  };
}
