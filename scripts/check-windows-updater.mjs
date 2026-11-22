// Run on Windows after building apps/daemon. Uses only a disposable task and fixture.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { updateServicePlan } from '../apps/daemon/dist/updates/servicePlan.js';
import { registerUpdateService } from '../apps/daemon/dist/updates/registerService.js';
import { assertWindowsTaskAbsent } from '../apps/daemon/dist/updates/windowsBootstrapService.js';

if (process.platform !== 'win32') throw Error('Native Windows is required for this check.');
const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
const powershell = join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
const userSid = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value']).trim();
// OpenSSH's Windows TEMP may have an ACL limited to the SSH logon SID.
// The interactive scheduled task must use a normal per-user application folder.
if (!process.env.LOCALAPPDATA) throw Error('LOCALAPPDATA is required for Windows acceptance');
const fixtures = join(process.env.LOCALAPPDATA, 'LucidityAcceptance');
await mkdir(fixtures, { recursive: true });
const home = await mkdtemp(join(fixtures, 'background acceptance '));
const logs = join(home, 'logs'); await mkdir(logs);
const fixture = join(home, 'fixture.cjs'), configPath = join(home, 'fixture.json');
await writeFile(configPath, '{}');
await writeFile(fixture, `const fs = require('node:fs'), path = require('node:path');
const directory = path.dirname(process.argv[2]);
fs.appendFileSync(path.join(directory, 'starts.txt'), process.pid + '\\n');
setInterval(() => {
 if (fs.existsSync(path.join(directory, 'stop'))) process.exit(0);
 if (fs.existsSync(path.join(directory, 'crash'))) { fs.unlinkSync(path.join(directory, 'crash')); process.exit(37); }
}, 200);
`);
const plan = updateServicePlan({ platform: 'win32', home, node: process.execPath, supervisorEntry: fixture, configPath, logs, uid: 0, userSid, systemRoot });
const originalName = plan.start.args[2];
const name = `${originalName}-Acceptance-${randomUUID()}`;
for (const command of [...plan.register, plan.start, plan.exists]) command.args = command.args.map(arg => arg === originalName ? name : arg);
const scheduler = plan.start.command;
async function waitFor(check, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 500)); }
  throw Error('Windows task acceptance timed out');
}
const starts = async () => (await readFile(join(home, 'starts.txt'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
const ready = () => run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTask -TaskName '${name}').State`]).trim() === 'Ready';
let registered = false;
let passed = false;
try {
  await assertWindowsTaskAbsent(powershell, name);
  await registerUpdateService(plan, ({ command, args }) => { run(command, args); }); registered = true;
  await assert.rejects(assertWindowsTaskAbsent(powershell, name), /unregister/);
  run(plan.start.command, plan.start.args);
  await waitFor(async () => (await starts()).length === 1, 20_000);
  await assert.rejects(assertWindowsTaskAbsent(powershell, name), /unregister/);
  console.log('PASS: per-user task launched the fixture. Check that no terminal remains open.');
  run(plan.start.command, plan.start.args);
  await new Promise(resolve => setTimeout(resolve, 1500));
  assert.equal((await starts()).length, 1, 'Duplicate scheduled start created a second process');
  await writeFile(join(home, 'crash'), '');
  console.log('Waiting for the configured one-minute crash restart.');
  await waitFor(async () => (await starts()).length === 2, 90_000);
  console.log('PASS: failure exit restarted the child once.');
  await writeFile(join(home, 'stop'), '');
  await waitFor(ready, 20_000);
  const result = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTaskInfo -TaskName '${name}').LastTaskResult`]).trim();
  assert.equal(result, '0');
  await assert.rejects(assertWindowsTaskAbsent(powershell, name), /unregister/);
  console.log('PASS: normal child exit completed the scheduled task. Login/reboot and real agent updates still need acceptance.');
  passed = true;
} catch (error) {
  console.error('Task diagnostics:', run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTaskInfo -TaskName '${name}' -ErrorAction SilentlyContinue) | Format-List LastRunTime,LastTaskResult`]));
  for (const file of ['updater.out.log', 'updater.err.log', 'updater-launch-error.log']) {
    const bytes = await readFile(join(logs, file)).catch(() => Buffer.alloc(0));
    const contents = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
    if (contents) console.error(`${file}: ${contents}`);
  }
  throw error;
} finally {
  await writeFile(join(home, 'stop'), '');
  if (registered) {
    await waitFor(ready, 20_000).catch(error => { throw Error(`Fixture may still be running. Retained ${name} and ${home}; no force termination.`, { cause: error }); });
    run(scheduler, ['/Delete', '/TN', name, '/F']);
    await assertWindowsTaskAbsent(powershell, name);
  }
  if (passed) await rm(home, { recursive: true, force: true });
  else console.error(`Retained fixture diagnostics in ${home}`);
}
