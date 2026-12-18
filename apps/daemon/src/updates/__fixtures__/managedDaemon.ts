import { appendFileSync, existsSync } from 'node:fs';
import { DaemonLease } from '../../daemonLease.js';
import { WorkAdmission } from '../admission.js';
import { attachUpdateControl } from '../processControl.js';

const trace = (event: string) => appendFileSync(process.env['TEST_TRACE']!, `${JSON.stringify({ event, pid: process.pid, version: process.env['TEST_VERSION'] })}\n`);
const lease = new DaemonLease(process.env['TEST_CONFIG']!);
const admission = new WorkAdmission();
trace('started_paused');
if (process.env['TEST_MODE'] === 'fail_start') process.exit(23);
let ran = false;
if (process.env['TEST_LEGACY_SUPERVISOR']) delete process.env['LUCIDITY_SUPERVISOR_EXPANDED_FEATURES'];
const control = attachUpdateControl({
  capabilities: () => process.env['TEST_CAPABILITIES']
    ? { computerId: 'fixture-computer', features: JSON.parse(process.env['TEST_CAPABILITIES']) } : undefined,
  version: process.env['TEST_MODE'] === 'wrong_version' ? '99.0.0' : process.env['TEST_VERSION']!,
  pause() { trace('pause'); return admission.pause(); },
  resume() {
    admission.resume();
    trace('resume');
    if (!ran && process.env['TEST_WORK_MS']) {
      ran = true;
      const finish = admission.enter();
      trace('work_started');
      const complete = () => { trace('work_finished'); finish(); };
      if (process.env['TEST_WORK_RELEASE']) {
        const timer = setInterval(() => {
          if (existsSync(process.env['TEST_WORK_RELEASE']!)) { clearInterval(timer); complete(); }
        }, 10);
      } else setTimeout(complete, Number(process.env['TEST_WORK_MS']));
    }
  },
  async shutdown() {
    trace('shutdown');
    if (process.env['TEST_MODE'] === 'hold_shutdown') await new Promise(() => {});
    lease.close();
    if (process.env['TEST_EXIT_RELEASE']) {
      trace('lease_released');
      await new Promise<void>(resolve => {
        const timer = setInterval(() => {
          if (existsSync(process.env['TEST_EXIT_RELEASE']!)) { clearInterval(timer); resolve(); }
        }, 10);
      });
    }
  },
});
if (process.env['TEST_MODE'] === 'fail_relay') process.exit(24);
trace('relay_ready');
control.announceReady();
