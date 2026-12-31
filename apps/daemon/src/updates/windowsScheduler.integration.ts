import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertWindowsTaskAbsent, windowsTaskState } from './windowsBootstrapService.js';
import { windowsUpdateServicePlan } from './windowsService.js';
import { windowsTaskRegistration } from './windowsTaskRegistration.js';

test('Windows scheduler uses system Utility under the rehearsal launcher environment', { timeout: 90_000 }, async () => {
  const systemRoot = process.env.SystemRoot;
  assert(process.platform === 'win32' && systemRoot);
  assert.equal(process.env.PSModulePath, undefined);
  const powershell = join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const sid = execFileSync(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
  const name = `Lucidity-Updater-${sid}-Acceptance-${randomUUID()}`;
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-scheduler-')));
  const definition = join(directory, 'fixture.xml');
  const plan = (version: string) => {
    const { contents } = windowsUpdateServicePlan({
      home: directory, node: process.execPath, supervisorEntry: join(directory, `${version}.mjs`),
      configPath: join(directory, 'bootstrap.json'), logs: directory, userSid: sid, systemRoot,
    });
    const hidden = contents.replace('<Hidden>false</Hidden>', '<Hidden>true</Hidden>');
    assert.notEqual(hidden, contents);
    return hidden;
  };
  const options = { sid, name, systemRoot, previous: plan('previous'), candidate: plan('candidate'),
    // This uniquely named fixture has no daemon or supervisor to lock.
    withStoppedOwnership: async <T>(operation: () => Promise<T>) => operation() };
  const adapter = windowsTaskRegistration(options);
  let verifiedAbsent = false;

  try {
    await writeFile(definition, options.previous, 'utf16le');
    console.log('windows-scheduler-fixture read-only started');
    await assertWindowsTaskAbsent(powershell, name);
    assert.deepEqual(await adapter.inspect(), { version: 'absent', running: false });
    verifiedAbsent = true;
    console.log('windows-scheduler-fixture read-only verified');

    console.log('windows-scheduler-fixture registration started');
    await adapter.register('previous');
    console.log('windows-scheduler-fixture registration verified');

    console.log('windows-scheduler-fixture readback started');
    assert.deepEqual(await windowsTaskState(powershell, name, definition),
      { registered: true, running: false, matches: true, enabled: true });
    await assert.rejects(assertWindowsTaskAbsent(powershell, name), /unregister/);
    console.log('windows-scheduler-fixture readback verified');

    console.log('windows-scheduler-fixture foreign started');
    const foreign = windowsTaskRegistration({ ...options, previous: options.previous
      .replace('Lucidity background computer agent', 'Foreign fixture description') });
    await assert.rejects(foreign.inspect(), /Windows task registration check or operation failed/);
    console.log('windows-scheduler-fixture foreign verified');
  } finally {
    if (verifiedAbsent) {
      console.log('windows-scheduler-fixture cleanup started');
      await adapter.detach('previous');
      await assertWindowsTaskAbsent(powershell, name);
    }
    await rm(directory, { recursive: true, force: true });
    if (verifiedAbsent) console.log('windows-scheduler-fixture cleanup verified');
  }
});
