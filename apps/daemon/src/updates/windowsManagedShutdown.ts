import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { waitForHandover } from './handoverControl.js';
import { readHandoverControl } from './handoverDiscovery.js';

type OwnedUpdater = {
  inspect(): Promise<{ version: string; running: boolean }>;
  /** Product callers check the launcher and both processes, and acquire the
   * unchanged supervisor/daemon ownership leases. */
  assertStopped(): Promise<void>;
};

/** Stop only the updater whose exact registered definition the scope can
 * verify. A successful local reply must be followed by native exit proof.
 * This leaves the registered task intact for separate guarded teardown. */
export async function stopWindowsManagedSupervisor(managed: string, updater: OwnedUpdater, timeout = 60_000) {
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120_000) throw Error('Invalid Windows shutdown deadline');
  const deadline = Date.now() + timeout;
  async function inspect() {
    const state = await updater.inspect();
    if (state.version !== 'previous') throw Error('Windows updater definition changed during shutdown');
    return state;
  }
  if (!(await inspect()).running) throw Error('Expected the verified Windows updater to be running');
  const descriptor = await readHandoverControl(join(managed, 'handover-control'));
  if (!(await inspect()).running) throw Error('The verified Windows updater exited before authenticated shutdown');
  const remaining = deadline - Date.now();
  if (remaining < 1) throw Error('Windows shutdown deadline expired');
  // The shutdown operation owns the drain, waits for child exit, and commits
  // the stop after attempting its authenticated acknowledgement.
  await waitForHandover(descriptor, 'shutdown', randomUUID(), remaining);
  do {
    if (!(await inspect()).running) {
      let stopped = false;
      try { await updater.assertStopped(); stopped = true; }
      catch { /* The launcher or owner locks may still be winding down. */ }
      if (stopped && !(await inspect()).running) return;
    }
    await delay(Math.max(0, Math.min(250, deadline - Date.now())));
  } while (Date.now() < deadline);
  throw Error('Could not prove Windows launcher, supervisor and daemon exit');
}
