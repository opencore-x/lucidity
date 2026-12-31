import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsReplacementOperations } from './windowsReplacement.js';
import { controlledReplacement } from './replacementControl.js';
import { windowsTaskRegistration, windowsTaskTeardown } from './windowsTaskRegistration.js';
import { windowsUpdateServicePlan } from './windowsService.js';
import { windowsTaskState } from './windowsBootstrapService.js';
import { registerUpdateService } from './registerService.js';
import { desktopServiceRegistration } from './desktopServiceRegistration.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';

const base = { sid: 'S-1-5-21-1-2-3-1001', name: 'Lucidity-Updater-S-1-5-21-1-2-3-1001', systemRoot: 'C:\\Windows',
  previous: '<previous/>', candidate: '<candidate/>', withStoppedOwnership: async <T>(run: () => Promise<T>) => run() };

test('registration validates identity and keeps mutations inside stopped ownership', async () => {
  let calls = 0, held = false;
  const run = async (_path: string, script: string, input: string) => {
    const { action, version } = JSON.parse(input); calls++;
    assert.equal(held, action === 'register' || action === 'detach');
    assert.match(script, /\[IO\.Path\]::Combine\(\$PSHOME, 'Modules', 'Microsoft\.PowerShell\.Utility', 'Microsoft\.PowerShell\.Utility\.psd1'\)/);
    assert.match(script, /Import-Module -Name \$moduleManifest -ErrorAction Stop[\s\S]*New-Object[\s\S]*ConvertFrom-Json/);
    return JSON.stringify({ version: action === 'detach' ? 'absent' : version ?? 'previous', running: false });
  };
  for (const options of [{ ...base, sid: 'SYSTEM' }, { ...base, name: 'unrelated' }, { ...base, systemRoot: 'relative' }])
    assert.throws(() => windowsTaskRegistration(options, run));
  const adapter = windowsTaskRegistration({ ...base, async withStoppedOwnership(operation) {
    held = true; try { return await operation(); } finally { held = false; }
  } }, run);
  await adapter.inspect(); await adapter.register('candidate'); await adapter.start('candidate'); await adapter.detach('candidate');
  assert.equal(calls, 4);
  const blocked = windowsTaskRegistration({ ...base, async withStoppedOwnership() { throw Error('owner active'); } }, run);
  await assert.rejects(blocked.register('candidate'), /owner active/);
  await assert.rejects(blocked.detach('previous'), /owner active/);
  assert.equal(calls, 4);
});

test('malformed scheduler evidence cannot be accepted', async () => {
  for (const output of ['{}', '{"version":"absent","running":"false"}', 'null', 'access denied', '{"version":"absent","running":true}']) {
    const adapter = windowsTaskRegistration(base, async () => output);
    await assert.rejects(adapter.inspect());
  }
});

test('single-definition teardown exposes only inspection and a guarded detach', async () => {
  const { candidate: _candidate, ...owner } = base;
  let held = false;
  const teardown = windowsTaskTeardown({ ...owner, async withStoppedOwnership(operation) {
    held = true;
    try { return await operation(); } finally { held = false; }
  } }, async (_powershell, _script, input) => {
    const request = JSON.parse(input);
    assert.equal(request.candidate, undefined);
    assert.equal(request.previous, owner.previous);
    if (request.action === 'inspect') assert.equal(held, false);
    else {
      assert.equal(request.action, 'detach');
      assert.equal(request.version, 'previous');
      assert.equal(held, true);
    }
    return JSON.stringify({ version: held ? 'absent' : 'previous', running: false });
  });
  assert.deepEqual(Object.keys(teardown), ['inspect', 'detach']);
  assert.equal((await teardown.inspect()).version, 'previous');
  assert.equal((await teardown.detach()).version, 'absent');
});

test('native Windows registers, starts, refuses running/foreign tasks and restores previous registration', {
  skip: process.platform !== 'win32', timeout: 120_000,
}, async t => {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const sid = execFileSync(join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'], { encoding: 'utf8' }).trim();
  const name = `Lucidity-Updater-${sid}-Acceptance-${randomUUID()}`;
  const { parent: directory } = await privateControlFixture(t, "lucidity-registration-é & O'Brien-");
  console.log('Acceptance task:', name, 'directory:', directory);
  const marker = join(directory, 'started');
  await mkdir(join(directory, 'logs'));
  const plans = [];
  for (const version of ['previous', 'candidate']) {
    const entry = join(directory, `${version}.cjs`);
    await writeFile(entry, `require('fs').writeFileSync(${JSON.stringify(marker)}, ${JSON.stringify(version)}); setTimeout(() => {}, 5000);`);
    plans.push(windowsUpdateServicePlan({ home: directory, node: process.execPath, supervisorEntry: entry,
      configPath: join(directory, 'bootstrap.json'), logs: join(directory, 'logs'), userSid: sid, systemRoot }));
  }
  const plan = plans[0]!;
  const options = { sid, name, systemRoot, previous: plan.contents, candidate: plans[1]!.contents,
    // These fixture tasks own no daemon/journal. Production must supply those locks.
    withStoppedOwnership: async <T>(run: () => Promise<T>) => run() };
  const adapter = windowsTaskRegistration(options);
  let prepared: 'previous' | 'candidate' = 'previous';
  const operations = windowsReplacementOperations({ ...options,
    async assertPrepared(version) { assert.equal(version, prepared); },
    async replace() { prepared = 'candidate'; }, async restore() { prepared = 'previous'; },
  });
  const control = controlledReplacement('unused-while-stopped', operations);
  async function stopped() {
    const deadline = Date.now() + 15_000;
    while ((await adapter.inspect()).running) {
      if (Date.now() > deadline) throw Error('Acceptance task did not exit');
      await delay(100);
    }
  }
  try {
    assert.deepEqual(await adapter.inspect(), { version: 'absent', running: false });
    // Exercise the desktop's first registration before testing replacement.
    // Only the unique fixture task may be created or started.
    for (const command of [...plan.register, plan.start]) {
      assert.deepEqual(command.args.slice(1, 3), ['/TN', `Lucidity-Updater-${sid}`]);
      command.args[2] = name;
    }
    const powershell = join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const inspect = () => desktopServiceRegistration({ platform: 'win32', home: directory, uid: 0, plan, args: [],
      powershell, taskName: name });
    assert.equal((await inspect()).registered, false);
    await registerUpdateService(plan);
    assert.deepEqual(await inspect(), { registered: true, start: [plan.start] });
    const other = join(directory, 'other.xml');
    await writeFile(other, plans[1]!.contents, 'utf16le');
    assert.equal((await windowsTaskState(powershell, name, other)).matches, false);
    execFileSync(plan.start.command, plan.start.args, { windowsHide: true, timeout: 15_000 });
    await stopped();
    assert.equal(await readFile(marker, 'utf8'), 'previous');
    await rm(marker);
    const { candidate: _candidate, ...owner } = options;
    const teardown = windowsTaskTeardown(owner);
    await assert.rejects(windowsTaskTeardown({ ...owner, previous: options.candidate }).detach());
    assert.equal((await teardown.detach()).version, 'absent');
    await adapter.register('previous'); await adapter.register('previous');
    await assert.rejects(adapter.register('candidate'));
    await assert.rejects(windowsTaskRegistration({ ...options, previous: options.previous.replace('Lucidity background computer agent', 'Unexpected description') }).inspect());
    await control.rollback.startPrevious();
    await control.rollback.startPrevious(); // An already-running retry must be harmless.
    await assert.rejects(adapter.detach('previous'));
    await stopped(); assert.equal(await readFile(marker, 'utf8'), 'previous');
    await control.forward.detach(randomUUID()); await adapter.detach('previous');
    await control.forward.replace();
    await adapter.register('candidate'); // Model interruption between registration and launch.
    await control.forward.start();
    await stopped(); assert.equal(await readFile(marker, 'utf8'), 'candidate');
    await control.rollback.detach(randomUUID()); await control.rollback.restore();
    await control.rollback.startPrevious();
    await stopped(); assert.equal(await readFile(marker, 'utf8'), 'previous');
    assert.equal((await adapter.inspect()).version, 'previous');
  } catch (error) {
    console.log('Scheduler result:', execFileSync(join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTaskInfo -TaskName '${name}').LastTaskResult`], { encoding: 'utf8' }).trim());
    for (const file of ['updater.out.log', 'updater.err.log', 'updater-launch-error.log'])
      console.log(file, await readFile(join(directory, 'logs', file), 'utf8').catch(() => 'No fixture log'));
    throw error;
  } finally {
    // Only the exact uniquely-named fixture is eligible for cleanup. Never kill it.
    await stopped();
    const state = await adapter.inspect();
    if (state.version !== 'absent') await adapter.detach(state.version);
    await rm(directory, { recursive: true, force: true });
  }
});
