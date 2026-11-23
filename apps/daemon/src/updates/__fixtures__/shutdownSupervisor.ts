import { dirname, join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { DaemonLease } from '../../daemonLease.js';
import { createHandoverShutdown } from '../handoverShutdown.js';
import { createUpdateServiceLifetime } from '../serviceLifetime.js';
import { publishHandoverControl } from '../handoverDiscovery.js';

let release!: () => void;
const drained = new Promise<void>(resolve => { release = resolve; });
process.on('message', (message: { directory?: string; release?: boolean }) => {
  if (message.release) { release(); return; }
  if (!message.directory) return;
  const directory = message.directory, owner = new DaemonLease(join(dirname(directory), 'supervisor-owner'));
  let id: string | undefined;
  let prepared: Promise<void> | undefined;
  const lifetime = createUpdateServiceLifetime({
    publishControl: () => publishHandoverControl(directory, shutdown), stopPolling() {}, stopConnection() {},
    stopService: () => drained, closeJournal() { owner.close(); process.disconnect?.(); },
  });
  const shutdown = createHandoverShutdown({
    prepareHandover(value) {
      if (id && id !== value) return Promise.reject(Error('Foreign owner'));
      id = value;
      return prepared ??= writeFile(join(dirname(directory), 'handover-owner'), value, { mode: 0o600 }).then(() => drained);
    },
    async cancelHandover() { throw Error('Unexpected cancellation'); },
  }, lifetime.stop, () => { process.exitCode = 1; });
  void lifetime.enableHandoverControl().then(() => process.send?.({ ready: true }), () => {
    owner.close(); process.send?.({ ready: false }); process.exitCode = 1; process.disconnect?.();
  });
});
