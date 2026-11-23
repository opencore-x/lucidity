import type { TestContext } from 'node:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export async function privateControlFixture(t: TestContext, prefix = 'lucidity-private-control-') {
  const parent = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  t.after(() => rm(parent, { recursive: true, force: true }));
  if (process.platform === 'win32') {
    // SSH's temporary directory can grant a session SID read access and omit
    // the account SID entirely. Model the installer-created parent explicitly;
    // never weaken production validation to accept that inherited temp ACL.
    const script = `$ErrorActionPreference = 'Stop'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
(Get-Item -LiteralPath '${parent.replace(/'/g, "''")}').SetAccessControl($acl)`;
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
  }
  return { parent, directory: join(parent, 'handover-control') };
}
