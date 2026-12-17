import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { windowsUpdateServicePlan } from './windowsService.js';
import type { upgradeBootstrap } from './bootstrapUpgrade.js';

type Execute = (command: string, args: string[]) => Promise<string>;
const execute: Execute = async (command, args) => (await promisify(execFile)(command, args,
  { timeout: 15_000, maxBuffer: 16_384, windowsHide: true })).stdout;
const taskState = z.object({ registered: z.boolean(), running: z.boolean(), matches: z.boolean().optional(),
  enabled: z.boolean().optional() }).strict();
const ps = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** A disabled or Ready task can still be started: require no registration and no
 * running instance. Enumeration includes hidden tasks and errors fail closed. */
export async function assertWindowsTaskAbsent(powershell: string, taskName: string, run: Execute = execute) {
  const state = await windowsTaskState(powershell, taskName, undefined, run);
  if (state.registered || state.running)
    throw Error('Finish active work, stop the updater cleanly and unregister its scheduled task before migrating. No task was stopped or changed.');
}

export async function windowsTaskState(powershell: string, taskName: string, definition?: string, run: Execute = execute) {
  if (!/^Lucidity-Updater-S-1-5-(?:\d+-)+\d+(?:-Acceptance-[a-f0-9-]+)?$/.test(taskName))
    throw Error('Unexpected Lucidity task identity');
  const script = `$ErrorActionPreference = 'Stop'
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$taskPath = ${ps(`\\${taskName}`)}
$tasks = @($scheduler.GetFolder('\\').GetTasks(1) | Where-Object { $_.Path -ieq $taskPath })
$registered = $tasks.Count -eq 1
$running = @($scheduler.GetRunningTasks(1) | Where-Object { $_.Path -ieq $taskPath }).Count -gt 0
${definition ? `if ($registered) {
  $actual = ([xml]($tasks[0].Xml)).Task
  $expected = ([xml](Get-Content -LiteralPath ${ps(definition)} -Raw)).Task
  $owner = $tasks[0].Definition.Principal.UserId
  if ($owner -notmatch '^S-1-') {
    $owner = ([System.Security.Principal.NTAccount]::new($owner)).Translate([System.Security.Principal.SecurityIdentifier]).Value
  }
  $matches = $tasks[0].Definition.Actions.Count -eq 1 -and
    $actual.Actions.Exec.Command -ceq $expected.Actions.Exec.Command -and
    $actual.Actions.Exec.Arguments -ceq $expected.Actions.Exec.Arguments -and
    $actual.Actions.Exec.WorkingDirectory -ceq $expected.Actions.Exec.WorkingDirectory -and
    $owner -eq $expected.Principals.Principal.UserId -and
    $actual.Principals.Principal.RunLevel -eq $expected.Principals.Principal.RunLevel -and
    $actual.Principals.Principal.LogonType -eq $expected.Principals.Principal.LogonType -and
    $actual.Settings.MultipleInstancesPolicy -eq $expected.Settings.MultipleInstancesPolicy
  $enabled = $tasks[0].Enabled
} else { $matches = $false; $enabled = $false }` : ''}
ConvertTo-Json -InputObject @{ registered = [bool]$registered; running = [bool]$running${definition ? '; matches = [bool]$matches; enabled = [bool]$enabled' : ''} } -Compress
`;
  return taskState.parse(JSON.parse(await run(powershell,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')])));
}

export async function windowsBootstrapService(options: {
  home: string; directory: string; logs: string; daemonDirectory: string; systemRoot: string;
}, run: Execute = execute): Promise<Parameters<typeof upgradeBootstrap>[1]> {
  const powershell = win32.join(options.systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const userSid = (await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'])).trim();
  const definition = (node: string, supervisorEntry: string, configPath: string) => windowsUpdateServicePlan({
    ...options, userSid, node, supervisorEntry, configPath,
  }).contents;
  // Validate identity and paths before inspecting or writing any installation.
  definition(win32.join(options.directory, 'node.exe'), win32.join(options.directory, 'updateService.js'),
    win32.join(options.directory, 'bootstrap.json'));
  return {
    daemonDirectory: options.daemonDirectory,
    // Keep the original XML location even when the config moves into a receipt directory.
    servicePath: win32.join(options.directory, 'windows-updater.xml'),
    serviceEncoding: 'utf16le', definition,
    assertUnloaded: () => assertWindowsTaskAbsent(powershell, `Lucidity-Updater-${userSid}`, run),
  };
}
