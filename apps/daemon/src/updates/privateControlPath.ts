import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import type { Stats } from 'node:fs';

const run = promisify(execFile);
const ps = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** This boundary is beneath an installer-trusted parent. It does not establish
 * trust in an arbitrary bootstrap path or protect against another process running
 * as the same OS account. Never use POSIX mode bits as Windows ACL evidence. */
async function windowsPath(path: string, directory: boolean, create: boolean, parent: boolean) {
  const powershell = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `$ErrorActionPreference = 'Stop'
$path = ${ps(path)}
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
if (${create ? '$true' : '$false'} -and -not [System.IO.Directory]::Exists($path)) {
  $security = New-Object System.Security.AccessControl.DirectorySecurity
  $security.SetOwner($sid)
  $security.SetAccessRuleProtection($true, $false)
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')
  $security.AddAccessRule($rule)
  $newDirectory = New-Object System.IO.DirectoryInfo($path)
  $newDirectory.Create($security)
}
$item = Get-Item -LiteralPath $path -Force
if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.PSIsContainer -ne ${directory ? '$true' : '$false'}) { throw 'Unexpected control path kind' }
$acl = $item.GetAccessControl()
$owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
# Elevated Windows processes can create files owned by Administrators. That
# privileged group can already take ownership; no other account owner is valid.
if ($owner -ne $sid.Value -and $owner -ne 'S-1-5-32-544') { throw 'Unexpected control path owner' }
if (${directory && !parent ? '$true' : '$false'} -and -not $acl.AreAccessRulesProtected) { throw 'Control directory inherits permissions' }
$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
$ownerFullControl = $false
foreach ($rule in $rules) {
  if ($rule.AccessControlType -ne 'Allow') { throw 'Unexpected deny rule on control path' }
  $identity = $rule.IdentityReference.Value
  if ($identity -eq $sid.Value -and ($rule.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) -eq 0 -and (($rule.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq [System.Security.AccessControl.FileSystemRights]::FullControl)) { $ownerFullControl = $true }
  if ($identity -ne $sid.Value -and -not (${parent ? '$true' : '$false'} -and (@('S-1-5-18', 'S-1-5-32-544') -contains $identity))) { throw 'Control path grants another identity access' }
}
if (-not $ownerFullControl) { throw 'Missing owner control permission' }
Write-Output 'PRIVATE_CONTROL_PATH_OK'
`;
  const result = await run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { timeout: 15_000, maxBuffer: 16_384, windowsHide: true });
  if (result.stdout.trim() !== 'PRIVATE_CONTROL_PATH_OK') throw Error('Unverified control path permissions');
}

async function macAcl(path: string) {
  // ACL grants can bypass owner-only mode bits. Reject every extended entry;
  // do not remove or rewrite permissions on an existing directory or file.
  const { stdout } = await run('/bin/ls', ['-lde', path], { timeout: 5000, maxBuffer: 16_384, env: { ...process.env, LC_ALL: 'C' } });
  if (!/^[d-][rwxStTs-]{9}[ @+]/.test(stdout) || /^\s*\d+: /m.test(stdout) || /^[d-][rwxStTs-]{9}\+/.test(stdout))
    throw Error('Control path has unsupported ACL permissions');
}

export async function assertPrivateControlPath(path: string, directory: boolean, parent = false): Promise<Stats> {
  if (!isAbsolute(path) || resolve(path) !== path || path.includes('\0')) throw Error('Expected a canonical absolute control path');
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile()) || (!directory && info.nlink !== 1))
    throw Error('Unsafe control path kind or link count');
  if (await realpath(path) !== path) throw Error('Control path must not traverse links');
  if (process.platform === 'win32') await windowsPath(path, directory, false, parent);
  else {
    if (!process.getuid || info.uid !== process.getuid() || (info.mode & (parent ? 0o022 : 0o077)) !== 0)
      throw Error('Control path is not restricted to its owner');
    // Linux ACL enumeration needs a separately validated implementation.
    if (process.platform !== 'darwin') throw Error('Private control provisioning is not supported on this platform');
    await macAcl(path);
  }
  return info;
}

/** Create only the dedicated leaf; never chmod/chown an existing installation. */
export async function preparePrivateControlDirectory(directory: string): Promise<Stats> {
  if (join(dirname(directory), 'handover-control') !== directory) throw Error('Expected the dedicated handover-control directory');
  await assertPrivateControlPath(dirname(directory), true, true);
  // Inspect an existing leaf before any native Create call, including dangling
  // junctions for which Directory.Exists reports false.
  try { await lstat(directory); return await assertPrivateControlPath(directory, true); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (process.platform === 'win32') await windowsPath(directory, true, true, false);
  else await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  return assertPrivateControlPath(directory, true);
}
