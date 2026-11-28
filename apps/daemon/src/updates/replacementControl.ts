import { readHandoverControl } from './handoverDiscovery.js';
import { waitForHandover } from './handoverControl.js';
import { setTimeout as delay } from 'node:timers/promises';
import type { ReplacementDriver, RollbackDriver } from './replacementHelper.js';

type Version = 'previous' | 'candidate';
/** Native operations are bound to exact saved service definitions, executable
 * paths and OS account. inspect rejects any foreign/ambiguous identity. detach
 * rechecks that identity before mutation; start is conditional, never overwrite.
 * start must idempotently register AND launch: registration alone is not success.
 * inspect describes registration, even after process exit. assertStopped proves
 * the supervisor and its launcher exited AND journal/daemon ownership are free.
 * detach rechecks stopped ownership immediately before unregistering; it never
 * force-kills a process. A signed shutdown reply is not proof of process exit.
 * replace/restore use the existing conditional bootstrap migration receipts. */
export type ReplacementOperations = {
  inspect(): Promise<Version | 'absent'>;
  assertStopped(): Promise<void>;
  detach(expected: Version): Promise<void>;
  start(expected: Version): Promise<void>;
  replace(): Promise<void>;
  restore(): Promise<void>;
};

/** The standalone helper discovers fresh credentials for every boundary. Stored
 * phases never stand in for live drain/identity evidence. No descriptor/key is
 * persisted in the helper journal or returned to its caller. */
export function controlledReplacement(directory: string, native: ReplacementOperations, timeout = 60_000): {
  forward: ReplacementDriver; rollback: RollbackDriver;
} {
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 24 * 60 * 60_000)
    throw Error('Invalid replacement control deadline');
  async function assertVersion(expected: Version) {
    if (await native.inspect() !== expected) throw Error('Replacement service identity changed');
  }
  async function command(expected: Version, action: 'prepare' | 'cancel' | 'shutdown', id: string, launching = false) {
    const deadline = Date.now() + timeout;
    let descriptor: Awaited<ReturnType<typeof readHandoverControl>>;
    for (;;) {
      await assertVersion(expected);
      try { descriptor = await readHandoverControl(directory); break; }
      catch (error) {
        // Native launch can return before publication. Only absence during
        // verification is retryable; invalid permissions/data and uncertain
        // authenticated operations still fail without retrying effects.
        if (!launching || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (Date.now() >= deadline) throw Error('Supervisor control publication deadline expired');
        await delay(Math.min(100, Math.max(0, deadline - Date.now())));
      }
    }
    await assertVersion(expected);
    const remaining = launching ? deadline - Date.now() : timeout;
    if (remaining <= 0) throw Error('Replacement control deadline expired');
    await waitForHandover(descriptor, action, id, remaining);
    await assertVersion(expected);
  }
  async function absent() {
    if (await native.inspect() !== 'absent') throw Error('Replacement requires an absent OS service');
    await native.assertStopped();
  }
  async function detach(id: string) {
    const current = await native.inspect();
    if (current !== 'absent') {
      // A helper can restart after shutdown but before unregistering. Discovery
      // may already be gone, so first inspect live process/lock ownership.
      let stopped = false;
      try { await native.assertStopped(); stopped = true; } catch { /* No exit proof yet. */ }
      if (!stopped) {
        await command(current, 'prepare', id);
        // A lost acknowledgement can accompany successful shutdown. Only live
        // exit/ownership proof can resolve that uncertainty, never the receipt.
        try { await command(current, 'shutdown', id); } catch { /* Verify below. */ }
        const deadline = Date.now() + timeout;
        for (;;) {
          await assertVersion(current);
          try { await native.assertStopped(); break; }
          catch {
            if (Date.now() >= deadline) throw Error('Supervisor exit and released ownership could not be proved');
            await delay(Math.min(100, deadline - Date.now()));
          }
        }
      }
      await assertVersion(current);
      await native.detach(current);
    }
    await absent();
  }
  async function start(expected: Version) {
    const current = await native.inspect();
    if (current !== 'absent' && current !== expected) throw Error('Replacement service identity changed');
    if (current === 'absent') await absent();
    // Registration may survive a helper crash before launch. Let the adapter
    // reconcile both steps, including an already-running matching service.
    await native.start(expected);
    await assertVersion(expected);
  }
  return {
    forward: {
      drain: id => command('previous', 'prepare', id), detach,
      async replace() { await absent(); await native.replace(); },
      start: () => start('candidate'), verify: id => command('candidate', 'prepare', id, true),
      resume: id => command('candidate', 'cancel', id),
    },
    rollback: {
      detach, async restore() { await absent(); await native.restore(); },
      startPrevious: () => start('previous'), verifyPrevious: id => command('previous', 'prepare', id, true),
      resumePrevious: id => command('previous', 'cancel', id),
    },
  };
}
