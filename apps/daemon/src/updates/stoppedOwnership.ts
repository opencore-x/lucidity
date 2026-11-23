import { join } from 'node:path';
import { DaemonLease } from '../daemonLease.js';
import { assertPrivateControlPath } from './privateControlPath.js';

/** Build once per trusted replacement intent, beneath installer-trusted paths.
 * Existing lease identities stay pinned across retries. This proves exclusive
 * ownership, not process death: assertProcessesExited must independently prove
 * launcher, supervisor and daemon exit, including orphan children. Same-account
 * or administrator path mutation is outside this boundary, as for control paths.
 * Do not wrap bootstrap migration callbacks: they acquire these locks themselves.
 */
export async function stoppedOwnership(options: {
  directory: string;
  daemonDirectory: string;
  assertProcessesExited(): Promise<void>;
}) {
  const { directory, daemonDirectory, assertProcessesExited } = options;
  if (typeof assertProcessesExited !== 'function') throw Error('Process-exit proof is required');
  const journal = join(directory, 'journal');
  const supervisorOwner = join(journal, 'owner');
  const paths = [directory, journal, supervisorOwner, daemonDirectory,
    join(supervisorOwner, 'daemon-owner.sqlite'), join(daemonDirectory, 'daemon-owner.sqlite')];
  async function inspect() {
    const result = [];
    for (const [index, path] of paths.entries())
      result.push(await assertPrivateControlPath(path, index < 4, index < 4));
    const supervisor = result[4]!, daemon = result[5]!;
    if (supervisor.dev === daemon.dev && supervisor.ino === daemon.ino) throw Error('Ownership files must be distinct');
    return result;
  }
  const identities = await inspect();
  async function unchanged() {
    const current = await inspect();
    if (current.some((value, index) => value.dev !== identities[index]!.dev || value.ino !== identities[index]!.ino))
      throw Error('Stopped ownership paths changed');
  }
  return async function withStoppedOwnership<T>(operation: () => Promise<T>): Promise<T> {
    await unchanged();
    const supervisor = new DaemonLease(supervisorOwner, { existingOnly: true });
    let daemon: DaemonLease | undefined;
    try {
      daemon = new DaemonLease(daemonDirectory, { existingOnly: true });
      await assertProcessesExited();
      // Recheck after asynchronous exit proof and while both leases are held.
      await unchanged();
      return await operation();
    } finally {
      try { daemon?.close(); } finally { supervisor.close(); }
    }
  };
}
