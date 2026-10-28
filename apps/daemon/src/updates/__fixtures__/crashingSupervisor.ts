import { fileURLToPath } from 'node:url';
import { ProcessRuntimeHost } from '../processHost.js';
import { DaemonLease } from '../../daemonLease.js';

const host = new ProcessRuntimeHost({
  resolveRuntime: async () => ({ entry: fileURLToPath(new URL('./managedDaemon.ts', import.meta.url)), cwd: process.cwd() }),
  assertStopped: () => { const lease = new DaemonLease(process.env['TEST_CONFIG']!); lease.close(); },
  execArgv: ['--import', fileURLToPath(import.meta.resolve('tsx'))],
});
await host.start('0.10.0');
await host.resume();
process.exit(77);
