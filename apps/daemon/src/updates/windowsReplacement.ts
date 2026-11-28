import { windowsTaskRegistration } from './windowsTaskRegistration.js';
import type { ReplacementOperations } from './replacementControl.js';

type Version = 'previous' | 'candidate';
type Registration = Parameters<typeof windowsTaskRegistration>[0];

/** Binds native registration to the helper; it does not provision trust or enable
 * production activation. The immutable definitions and migration callbacks must
 * belong to one receipt and installation, under the helper's exclusive lease.
 * withStoppedOwnership proves process exit and holds journal/daemon locks.
 * Migration callbacks acquire their own locks, as upgradeBootstrap does.
 * assertPrepared verifies the selected definition, config and receipt before
 * registration/launch. A scheduler acknowledgement is not service readiness. */
export function windowsReplacementOperations(options: Registration & {
  assertPrepared(version: Version): Promise<void>;
  replace(): Promise<void>;
  restore(): Promise<void>;
}, createTask = windowsTaskRegistration): ReplacementOperations {
  const task = createTask(options);
  const assertStopped = () => options.withStoppedOwnership(async () => {
    if ((await task.inspect()).running) throw Error('Windows updater launcher is still running');
  });
  async function absent() {
    if ((await task.inspect()).version !== 'absent') throw Error('Windows replacement requires an absent task');
    await assertStopped();
  }
  return {
    inspect: async () => (await task.inspect()).version,
    assertStopped,
    detach: async version => { await task.detach(version); },
    async start(version) {
      const state = await task.inspect();
      if (state.version === 'absent') {
        await options.withStoppedOwnership(async () => {
          await options.assertPrepared(version);
          // The outer guard holds ownership through validation and registration.
          const guarded = createTask({ ...options, withStoppedOwnership: operation => operation() });
          await guarded.register(version);
        });
      } else if (state.version !== version) throw Error('Windows replacement task identity changed');
      else if (!state.running) {
        // A stopped launcher can still have an orphan child holding ownership.
        await options.withStoppedOwnership(() => options.assertPrepared(version));
      }
      // Also check retries after registration and before invoking a stopped task.
      await options.assertPrepared(version);
      await task.start(version);
    },
    async replace() { await absent(); await options.replace(); await absent(); },
    async restore() { await absent(); await options.restore(); await absent(); },
  };
}
