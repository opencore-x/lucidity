import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { z } from 'zod';

type Version = 'previous' | 'candidate';
const resultSchema = z.object({ version: z.enum(['previous', 'candidate', 'absent']), running: z.boolean() }).strict()
  .refine(state => state.version !== 'absent' || !state.running, 'Orphan running task');
export type WindowsTaskState = z.infer<typeof resultSchema>;
type Execute = (powershell: string, script: string, input: string) => Promise<string>;
const execute: Execute = (powershell, script, input) => new Promise((resolve, reject) => {
  const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { timeout: 15_000, maxBuffer: 131_072, windowsHide: true }, (error, stdout) => {
      // XML can contain private paths/arguments. Never surface PowerShell's command dump.
      if (error) reject(Error('Windows task registration check or operation failed'));
      else resolve(stdout);
    });
  child.stdin!.on('error', () => {}); child.stdin!.end(input);
});

// Resolve the built-in module from the Windows PowerShell executable's home.
// Loading by name makes scheduler startup depend on module autoload and the
// caller's module search path.
export function windowsSchedulerModuleImport(module: 'Utility' | 'Management') {
  const name = `Microsoft.PowerShell.${module}`;
  return `
 $moduleManifest = [IO.Path]::Combine($PSHOME, 'Modules', '${name}', '${name}.psd1')
 if (-not [IO.File]::Exists($moduleManifest)) { throw 'Windows PowerShell system module is unavailable' }
 Microsoft.PowerShell.Core\\Import-Module -Name $moduleManifest -ErrorAction Stop`;
}

// Both desktop setup and replacement compare scheduler definitions for the
// signed-in SID. Normalizing a definition never registers or updates a task.
export const windowsTaskNormalization = `
 function Xml-Text([string]$value) {
  $value = $value.TrimStart([char]0xfeff)
  $settings = New-Object System.Xml.XmlReaderSettings
  $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $reader = [System.Xml.XmlReader]::Create((New-Object System.IO.StringReader($value)), $settings)
  try {
   $xml = New-Object System.Xml.XmlDocument
   $xml.XmlResolver = $null
   $xml.Load($reader)
   return $xml.DocumentElement.OuterXml
  } finally { $reader.Dispose() }
 }
 function Account-Sid([string]$identity) {
  if ($identity -notmatch '^S-1-') {
   $identity = (New-Object System.Security.Principal.NTAccount($identity)).Translate([System.Security.Principal.SecurityIdentifier]).Value
  }
  if ($identity -cne $sid) { throw 'Wrong account identity' }
  return $identity
 }
 function Normalize($definition) {
  $principal = $definition.Principal
  $null = Account-Sid ([string]$principal.UserId)
  if ($principal.LogonType -ne 3 -or $principal.RunLevel -ne 0) { throw 'Wrong principal' }
  $principal.UserId = $sid
  foreach ($trigger in $definition.Triggers) {
   if ($trigger.Type -eq 9) {
    $null = Account-Sid ([string]$trigger.UserId)
    $trigger.UserId = $sid
   }
  }
  return (Xml-Text $definition.XmlText)
 }`;

// Full definitions are normalized through the scheduler itself, then compared as
// XML without formatting whitespace. No action, setting or trigger is ignored.
// TASK_CREATE=2 prevents replacement of a registration created after inspection.
const script = `$ErrorActionPreference = 'Stop'
try {
${windowsSchedulerModuleImport('Utility')}
 [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
 $inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
 $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 if ($sid -cne $inputData.sid) { throw 'Wrong account' }
 $scheduler = New-Object -ComObject 'Schedule.Service'
 $scheduler.Connect()
 $folder = $scheduler.GetFolder('\\')
 $taskName = [string]$inputData.name
 $taskPath = '\\' + $taskName
${windowsTaskNormalization}
 $definitions = @{}
 $expected = @{}
 foreach ($version in @('previous', 'candidate')) {
  if ($version -eq 'candidate' -and -not $inputData.candidate) { continue }
  $definition = $scheduler.NewTask(0)
  $definition.XmlText = Xml-Text ([string]$inputData.$version)
  $definition.RegistrationInfo.URI = $taskPath
  $definitions[$version] = $definition
  $expected[$version] = Normalize $definition
 }
 if ($expected.ContainsKey('candidate') -and $expected.previous -ceq $expected.candidate) { throw 'Ambiguous definitions' }
 function Inspect {
  $tasks = @($folder.GetTasks(1) | Where-Object { $_.Path -ieq $taskPath })
  $instances = @($scheduler.GetRunningTasks(1) | Where-Object { $_.Path -ieq $taskPath })
  if ($tasks.Count -eq 0) {
   if ($instances.Count -ne 0) { throw 'Orphan running task' }
   return @{ version = 'absent'; running = $false }
  }
  if ($tasks.Count -ne 1) { throw 'Ambiguous task' }
  $task = $tasks[0]
  $xml = Normalize $task.Definition
  $version = if ($xml -ceq $expected.previous) { 'previous' } elseif ($xml -ceq $expected.candidate) { 'candidate' } else { throw 'Foreign task definition' }
  if ($task.State -notin @(1, 2, 3, 4)) { throw 'Unknown task state' }
  return @{ version = $version; running = [bool]($instances.Count -gt 0 -or $task.GetInstances(0).Count -gt 0 -or $task.State -in @(2, 4)) }
 }
 $state = Inspect
 $version = [string]$inputData.version
 switch ($inputData.action) {
  'inspect' {}
  'register' {
   if ($state.version -eq 'absent') {
    $null = $folder.RegisterTaskDefinition($taskName, $definitions[$version], 2, $sid, $null, 3, $null)
   } elseif ($state.version -cne $version) { throw 'Different registration' }
   $state = Inspect
   if ($state.version -cne $version) { throw 'Registration not verified' }
  }
  'detach' {
   if ($state.version -ne 'absent') {
    if ($state.version -cne $version -or $state.running) { throw 'Task still running or changed' }
    $folder.DeleteTask($taskName, 0)
   }
   $state = Inspect
   if ($state.version -ne 'absent') { throw 'Task not removed' }
  }
  'start' {
   if ($state.version -cne $version) { throw 'Different registration' }
   if (-not $state.running) { $null = $folder.GetTask($taskName).Run($null) }
   $state = Inspect
   if ($state.version -cne $version) { throw 'Started identity changed' }
  }
  default { throw 'Unknown task operation' }
 }
 ConvertTo-Json -InputObject $state -Compress
} catch { [Console]::Error.WriteLine('Windows task identity or state check failed'); exit 1 }
`;

/** Registration primitive, not an installer or production activation entrypoint.
 * Caller supplies immutable trusted definitions and holds helper exclusivity.
 * withStoppedOwnership must hold supervisor/daemon locks and prove launcher exit
 * across register/detach. Scheduler state alone cannot prove child-process exit.
 * Same-account or administrator edits are outside this boundary's isolation.
 * start only acknowledges the scheduler request; authenticate readiness separately.
 */
type TaskOwner = {
  sid: string; name: string; systemRoot: string; previous: string;
  withStoppedOwnership<T>(operation: () => Promise<T>): Promise<T>;
};

function taskCommands(options: TaskOwner & { candidate?: string }, run: Execute) {
  if (!/^S-1-5-(?:\d+-)+\d+$/.test(options.sid) ||
    !(options.name === `Lucidity-Updater-${options.sid}` || new RegExp(`^Lucidity-Updater-${options.sid}-Acceptance-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$`).test(options.name)))
    throw Error('Invalid Windows updater identity');
  if (!win32.isAbsolute(options.systemRoot) || /[\0\r\n]/.test(options.systemRoot)) throw Error('Invalid Windows system path');
  const { previous, candidate, sid, name } = options;
  for (const value of candidate === undefined ? [previous] : [previous, candidate])
    if (!value || Buffer.byteLength(value) > 65_536) throw Error('Invalid Windows task definition');
  const powershell = win32.join(options.systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  async function call(action: 'inspect' | 'register' | 'detach' | 'start', version?: Version) {
    return resultSchema.parse(JSON.parse(await run(powershell, script, JSON.stringify({ sid, name, previous, candidate, action, version }))));
  }
  return {
    inspect: () => call('inspect'),
    register: (version: Version) => options.withStoppedOwnership(() => call('register', version)),
    detach: (version: Version) => options.withStoppedOwnership(() => call('detach', version)),
    start: (version: Version) => call('start', version),
  };
}

export function windowsTaskRegistration(options: TaskOwner & { candidate: string }, run: Execute = execute) {
  if (!options.candidate) throw Error('Require the candidate task definition');
  return taskCommands(options, run);
}

/** Inspect and detach one verified definition without registering or starting a task. */
export function windowsTaskTeardown(options: TaskOwner, run: Execute = execute) {
  const { inspect, detach } = taskCommands(options, run);
  return { inspect, detach: () => detach('previous') };
}
