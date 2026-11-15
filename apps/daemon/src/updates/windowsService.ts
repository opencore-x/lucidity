import { win32 as path } from 'node:path';
import type { UpdateServicePlan } from './servicePlan.js';

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const ps = (value: string) => `'${value.replace(/'/g, "''")}'`;
// CommandLineToArgvW quoting, not cmd.exe escaping. Backslashes before quotes
// (including the closing quote) must be doubled.
export const windowsArgument = (value: string) => `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/g, '$&$&')}"`;

export function windowsUpdateServicePlan(options: {
  home: string; node: string; supervisorEntry: string; configPath: string; logs: string; userSid: string; systemRoot: string;
}): UpdateServicePlan {
  if (!/^S-1-5-(?:\d+-)+\d+$/.test(options.userSid)) throw Error('Expected the signed-in Windows user SID');
  for (const value of [options.home, options.node, options.supervisorEntry, options.configPath, options.logs, options.systemRoot])
    if (!path.isAbsolute(value) || /[\0\r\n"]/.test(value)) throw Error('Service paths must be absolute single-line Windows paths without quotes');
  const taskName = `Lucidity-Updater-${options.userSid}`;
  const directory = path.dirname(options.configPath);
  const launcher = path.join(directory, 'windows-updater.ps1');
  const definition = path.join(directory, 'windows-updater.xml');
  const powershell = path.join(options.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const scheduler = path.join(options.systemRoot, 'System32', 'schtasks.exe');
  const script = `$ErrorActionPreference = 'Stop'
while ($true) {
 try {
  $process = Start-Process -FilePath ${ps(options.node)} -ArgumentList ${ps([options.supervisorEntry, options.configPath].map(windowsArgument).join(' '))} -WorkingDirectory ${ps(options.home)} -WindowStyle Hidden -RedirectStandardOutput ${ps(path.join(options.logs, 'updater.out.log'))} -RedirectStandardError ${ps(path.join(options.logs, 'updater.err.log'))} -PassThru -Wait
  if ($process.ExitCode -eq 0) { exit 0 }
  ('Lucidity supervisor exited with code ' + $process.ExitCode + '; retrying in 60 seconds') | Out-File -LiteralPath ${ps(path.join(options.logs, 'updater-launch-error.log'))} -Append
 } catch {
  $_ | Out-File -LiteralPath ${ps(path.join(options.logs, 'updater-launch-error.log'))} -Append
 }
 Start-Sleep -Seconds 60
}
`;
  // An embedded command avoids requiring script-file execution on a default
  // Windows account. Keep the readable copy for inspection; never change policy.
  return {
    path: definition,
    // schtasks expects Unicode XML; keep the BOM and declaration in agreement.
    encoding: 'utf16le',
    supportFiles: [{ path: launcher, contents: script }],
    contents: `\uFEFF<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<RegistrationInfo><Description>Lucidity background computer agent</Description></RegistrationInfo>
<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(options.userSid)}</UserId></LogonTrigger></Triggers>
<Principals><Principal id="Owner"><UserId>${xml(options.userSid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>false</AllowHardTerminate><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings><AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled><Hidden>false</Hidden><RunOnlyIfIdle>false</RunOnlyIfIdle><WakeToRun>false</WakeToRun><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority><RestartOnFailure><Interval>PT1M</Interval><Count>255</Count></RestartOnFailure></Settings>
<Actions Context="Owner"><Exec><Command>${xml(powershell)}</Command><Arguments>${xml(['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')].join(' '))}</Arguments><WorkingDirectory>${xml(options.home)}</WorkingDirectory></Exec></Actions>
</Task>
`,
    register: [{ command: scheduler, args: ['/Create', '/TN', taskName, '/XML', definition] }],
    start: { command: scheduler, args: ['/Run', '/TN', taskName] },
    exists: { command: scheduler, args: ['/Query', '/TN', taskName] },
  };
}
