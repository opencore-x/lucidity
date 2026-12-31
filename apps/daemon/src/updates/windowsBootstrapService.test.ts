import test from 'node:test';
import assert from 'node:assert/strict';
import { assertWindowsTaskAbsent, windowsBootstrapService, windowsTaskState } from './windowsBootstrapService.js';

const sid = 'S-1-5-21-123-456-789-1001';
const taskName = `Lucidity-Updater-${sid}`;
const powershell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';

test('Windows migration rejects registered, disabled and orphaned running tasks', async () => {
  for (const state of [{ registered: true, running: false }, { registered: false, running: true },
    { registered: true, running: true }]) {
    await assert.rejects(assertWindowsTaskAbsent(powershell, taskName, async () => JSON.stringify(state)), /unregister/);
  }
  await assertWindowsTaskAbsent(powershell, taskName, async (command, args) => {
    assert.equal(command, powershell);
    assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const script = Buffer.from(args[3]!, 'base64').toString('utf16le');
    assert.match(script, /\[IO\.Path\]::Combine\(\$PSHOME, 'Modules', 'Microsoft\.PowerShell\.Utility', 'Microsoft\.PowerShell\.Utility\.psd1'\)/);
    assert.match(script, /Import-Module -Name \$moduleManifest -ErrorAction Stop[\s\S]*New-Object -ComObject/);
    assert.doesNotMatch(script, /Microsoft\.PowerShell\.Management/);
    assert.ok(script.includes('GetTasks(1)') && script.includes('GetRunningTasks(1)'));
    assert.ok(script.includes(`\\${taskName}`));
    assert.doesNotMatch(script, /DeleteTask|Stop-ScheduledTask|RegisterTask|\.Stop\(/);
    return '{"registered":false,"running":false}';
  });
});

test('Windows definition readback imports stock Management before reading the saved XML', async () => {
  const xml = 'C:\\Fixture\\registration.xml';
  const state = { registered: true, running: false, matches: true, enabled: true };
  assert.deepEqual(await windowsTaskState(powershell, taskName, xml, async (_command, args) => {
    const script = Buffer.from(args[3]!, 'base64').toString('utf16le');
    assert.match(script, /if \(\$registered\) \{[\s\S]*\[IO\.Path\]::Combine\(\$PSHOME, 'Modules', 'Microsoft\.PowerShell\.Management', 'Microsoft\.PowerShell\.Management\.psd1'\)/);
    assert.match(script, /Import-Module -Name \$moduleManifest -ErrorAction Stop[\s\S]*Get-Content -LiteralPath/);
    assert.ok(script.includes(`Get-Content -LiteralPath '${xml}' -Raw`));
    return JSON.stringify(state);
  }), state);
});

test('Windows inspection fails closed on scheduler failure, invalid identity or malformed output', async () => {
  await assert.rejects(assertWindowsTaskAbsent(powershell, taskName, async () => { throw Error('access denied'); }), /access denied/);
  for (const output of ['', 'null', '{}', '{"registered":"false","running":false}', '{"registered":false}'])
    await assert.rejects(assertWindowsTaskAbsent(powershell, taskName, async () => output));
  await assert.rejects(assertWindowsTaskAbsent(powershell, "unrelated'; stop-process node", async () => {
    assert.fail('Invalid identity must not execute');
  }), /identity/);
});

test('Windows migration keeps the original XML destination and embeds replacement executable paths', async () => {
  const options = await windowsBootstrapService({ home: 'C:\\Users\\Test User', directory: 'C:\\Users\\Test User\\.lucidity\\updates',
    logs: 'C:\\Users\\Test User\\.lucidity\\logs', daemonDirectory: 'C:\\Users\\Test User\\.lucidity', systemRoot: 'C:\\Windows' },
  async (_command, args) => args.includes('-Command') ? sid : '{"registered":false,"running":false}');
  assert.equal(options.servicePath, 'C:\\Users\\Test User\\.lucidity\\updates\\windows-updater.xml');
  assert.equal(options.serviceEncoding, 'utf16le');
  const definition = options.definition('C:\\New Node\\node.exe', 'C:\\Runtime\\updateService.js', 'C:\\Receipt\\bootstrap.json');
  assert.ok(definition.startsWith('\uFEFF<?xml version="1.0" encoding="UTF-16"?>'));
  const encoded = definition.match(/-EncodedCommand ([A-Za-z0-9+/=]+)/)![1]!;
  const script = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.ok(script.includes('C:\\New Node\\node.exe') && script.includes('C:\\Receipt\\bootstrap.json'));
  assert.doesNotMatch(script, /windows-updater\.ps1/); // The original readable sidecar is not executed.
  await options.assertUnloaded();
});
