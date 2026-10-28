import { appendFileSync } from 'node:fs';
import { DaemonLease } from '../../daemonLease.js';
import { ManagedDaemonLifecycle } from '../managedLifecycle.js';

const trace = (event: string) => appendFileSync(process.env['TEST_TRACE']!, `${JSON.stringify({ event, pid: process.pid })}\n`);
const lifecycle = new ManagedDaemonLifecycle(process.env['TEST_VERSION']!);
const lease = new DaemonLease(process.env['TEST_CONFIG']!);
trace('started_paused');
lifecycle.admission.onResume(() => {
  trace('resumed');
  void lifecycle.admission.run(async () => {
    trace('work_started');
    await new Promise((resolve) => setTimeout(resolve, 100));
    trace('work_finished');
  });
});
// A relay reply before recovery completes must not open admission or announce ready.
lifecycle.relayChanged(true);
setTimeout(() => {
  trace('initialized');
  lifecycle.initialize(async () => {
    trace('shutdown');
    lease.close();
  });
}, Number(process.env['TEST_INITIALIZE_MS'] ?? '20'));
