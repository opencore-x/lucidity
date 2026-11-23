import { readHandoverControl } from './handoverDiscovery.js';
import { waitForHandover } from './handoverControl.js';
import type { ReplacementDriver, RollbackDriver } from './replacementHelper.js';

type Version = 'previous' | 'candidate';
/** Native operations are bound to exact saved service definitions, executable
 * paths and OS account. inspect rejects any foreign/ambiguous identity. detach
 * rechecks that identity before mutation; start is conditional, never overwrite.
 * assertStopped proves both supervisor journal and daemon ownership are free.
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
  async function assertVersion(expected: Version) {
    if (await native.inspect() !== expected) throw Error('Replacement service identity changed');
  }
  async function command(expected: Version, action: 'prepare' | 'cancel', id: string) {
    await assertVersion(expected);
    await waitForHandover(await readHandoverControl(directory), action, id, timeout);
    await assertVersion(expected);
  }
  async function absent() {
    if (await native.inspect() !== 'absent') throw Error('Replacement requires an absent OS service');
    await native.assertStopped();
  }
  async function detach(id: string) {
    const current = await native.inspect();
    if (current !== 'absent') {
      await command(current, 'prepare', id);
      await native.detach(current);
    }
    await absent();
  }
  async function start(expected: Version) {
    if (await native.inspect() === expected) return; // Retry after a lost registration reply.
    await absent();
    await native.start(expected);
    await assertVersion(expected);
  }
  return {
    forward: {
      drain: id => command('previous', 'prepare', id), detach,
      async replace() { await absent(); await native.replace(); },
      start: () => start('candidate'), verify: id => command('candidate', 'prepare', id),
      resume: id => command('candidate', 'cancel', id),
    },
    rollback: {
      detach, async restore() { await absent(); await native.restore(); },
      startPrevious: () => start('previous'), verifyPrevious: id => command('previous', 'prepare', id),
      resumePrevious: id => command('previous', 'cancel', id),
    },
  };
}
