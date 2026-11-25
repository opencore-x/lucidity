import { fileURLToPath } from 'node:url';
import { ProcessRuntimeHost } from '../processHost.js';
import { DaemonLease } from '../../daemonLease.js';
import { UpdateJournal } from '../journal.js';

const host = new ProcessRuntimeHost({
  launchJournal: process.env['TEST_JOURNAL'] ? new UpdateJournal(process.env['TEST_JOURNAL'], { version: '0.10.0', stateEpoch: 1, channel: 'stable' }) : undefined,
  resolveRuntime: async () => ({ entry: fileURLToPath(new URL('./managedDaemon.ts', import.meta.url)), cwd: process.cwd() }),
  assertStopped: () => { const lease = new DaemonLease(process.env['TEST_CONFIG']!); lease.close(); },
  execArgv: ['--import', import.meta.resolve('tsx')],
});
await host.start('0.10.0');
await host.resume();
process.exit(77);
