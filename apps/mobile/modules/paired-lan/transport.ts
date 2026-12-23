import {
  isPairedLanAddress, PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES, pairedLanTarget,
  PairedLanReadError, throwIfLanReadAborted,
} from '@lucidity/shared/paired-lan-reads';
import type { MobileLanTransport } from '../../lib/pairedLanReadRoute';

export interface PairedLanNative {
  resolve(id: string, handle: string, hostname: string): Promise<string[]>;
  post(id: string, handle: string, hostname: string, port: number, address: string, body: string, budget: number):
    Promise<{ status: number; body: string }>;
  cancel(id: string): void | Promise<void>;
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
  return {
    async resolveLocal(hostname, signal) {
      const canonical = pairedLanTarget({ hostname, port: 1 }).hostname;
      return runNative(native, signal, id => native.resolve(id, identityHandle, canonical));
    },
    async post(handle, { hostname, port, address }, body, signal, budget) {
      const target = pairedLanTarget({ hostname, port });
      if (handle !== identityHandle || !isPairedLanAddress(address) || !Number.isInteger(budget) || budget < 1 || budget > 800 ||
          !body.length || body.length > PAIRED_LAN_REQUEST_BYTES) throw new PairedLanReadError('denied');
      const reply = await runNative(native, signal, id => native.post(id, handle, target.hostname, target.port, address, body, budget));
      if (!Number.isInteger(reply.status) || reply.status < 100 || reply.status > 599 ||
          typeof reply.body !== 'string' || reply.body.length > PAIRED_LAN_REPLY_BYTES) throw new PairedLanReadError('failed');
      return reply;
    },
  };
}
