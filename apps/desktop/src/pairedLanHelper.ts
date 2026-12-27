import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import { PairedLanReadError, type PairedLanReadIo } from '@lucidity/shared/paired-lan-reads';

type Child = ChildProcessByStdio<Writable, Readable, null>;
type Waiter = { resolve(value: unknown): void; reject(error: unknown): void };
type Scope = LanEnrollment['pair']['peer'];

const codes: Record<string, PairedLanReadError['code']> =
  // A refused Local Network permission leaves the read to the relay, as on the phone.
  { LAN_DENIED: 'denied', LAN_PERMISSION_DENIED: 'unreachable', LAN_UNREACHABLE: 'unreachable' };

/** Desktop's side of the Secure Enclave helper. Private keys never cross this pipe,
 * and they are gone when the helper exits. */
export function pairedLanHelper(executable: string, args: readonly string[] = [], timeoutMs = 10_000) {
  let running: { child: Child; waiting: Map<number, Waiter> } | undefined;
  let closed = false;
  let next = 0;
  let revision = 0;

  function start() {
    const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const current = { child, waiting: new Map<number, Waiter>() };
    const stopped = () => {
      if (running === current) running = undefined;
      for (const waiter of current.waiting.values()) waiter.reject(new PairedLanReadError('failed'));
      current.waiting.clear();
    };
    createInterface({ input: child.stdout }).on('line', line => {
      let message: { id: number; value?: unknown; error?: string };
      try { message = JSON.parse(line); } catch { child.kill(); return; }
      const waiter = current.waiting.get(message.id);
      current.waiting.delete(message.id);
      if (message.error) waiter?.reject(new PairedLanReadError(codes[message.error] ?? 'failed'));
      else waiter?.resolve(message.value);
    });
    child.once('error', stopped);
    child.once('close', stopped);
    child.stdin.on('error', () => child.kill());
    return current;
  }

  function call(op: string, fields: object, signal?: AbortSignal) {
    return new Promise<unknown>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      if (closed) return reject(new PairedLanReadError('failed'));
      const { child, waiting } = running ??= start();
      const id = ++next;
      const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
      // A helper that stops answering is replaced, which also destroys its keys.
      const timer = setTimeout(() => child.kill(), timeoutMs);
      const settled = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
      const abort = () => {
        waiting.delete(id);
        settled();
        send({ id: ++next, op: 'cancel', target: id });
        reject(signal!.reason);
      };
      waiting.set(id, {
        resolve: value => { settled(); resolve(value); },
        reject: error => { settled(); reject(error); },
      });
      signal?.addEventListener('abort', abort, { once: true });
      send({ ...fields, id, op });
    });
  }

  const enrolled = (handle: string, enrollment: LanEnrollment) =>
    ({ handle, enrollment: JSON.stringify(enrollment), scope: enrollment.pair.peer });

  return {
    /** The custody half of the shared client store. */
    native: {
      prepare: () => call('prepare', {}) as Promise<{ handle: string; publicKey: string }>,
      sign: (_revision: string, handle: string, message: string) => call('sign', { handle, message }) as Promise<string>,
      installIdentity: (_revision: string, handle: string, enrollment: LanEnrollment) =>
        call('install', enrolled(handle, enrollment)) as Promise<boolean>,
      matchesIdentity: (handle: string, enrollment: LanEnrollment) =>
        call('matches', enrolled(handle, enrollment)) as Promise<boolean>,
      discard: async (_revision: string, handle: string) => { await call('discard', { handle }); },
    },
    /** Select the installed enrollment for reads. */
    apply: (handle: string, enrollment: LanEnrollment) =>
      call('apply', { ...enrolled(handle, enrollment), revision: ++revision }) as Promise<boolean>,
    /** Written to the pipe at once, so no later read can use the old selection. */
    async withdraw() {
      if (running) await call('withdraw', { revision: ++revision });
    },
    transport: (scope: Scope): PairedLanReadIo => ({
      resolveLocal: (hostname, signal) => call('resolve', { scope, hostname }, signal) as Promise<string[]>,
      post: ({ hostname, port, address }, body, signal, budget) =>
        call('post', { scope, hostname, port, address, body, budget }, signal) as Promise<{ status: number; body: string }>,
    }),
    close() {
      closed = true;
      running?.child.stdin.end();
    },
  };
}
