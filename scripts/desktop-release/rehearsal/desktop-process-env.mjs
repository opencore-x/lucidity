import { realpathSync } from 'node:fs';
import { win32 } from 'node:path';

const launchKeys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
  'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
export const windowsSchedulerMachineKeys = ['COMPUTERNAME', 'OS', 'PROCESSOR_ARCHITECTURE', 'windir',
  'SystemDrive', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC'];

export function desktopProcessEnv(source = process.env, {
  platform = process.platform, resolve = realpathSync.native, includeMachine = true,
} = {}) {
  const keys = platform === 'win32' && includeMachine ? [...launchKeys, ...windowsSchedulerMachineKeys] : launchKeys;
  const env = Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  if (platform !== 'win32') return env;

  const root = env.SystemRoot;
  if (typeof root !== 'string' || !/^[A-Za-z]:\\[^:;%"<>|?*\x00-\x1f]+$/.test(root) || win32.normalize(root) !== root)
    throw Error('Expected a canonical Windows SystemRoot');
  const modules = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
  let canonical;
  try { canonical = resolve(modules); } catch { throw Error('Windows PowerShell system modules are unavailable'); }
  if (canonical.toLowerCase() !== modules.toLowerCase())
    throw Error('Windows PowerShell system modules resolved outside their expected path');
  env.PSModulePath = canonical;
  return env;
}
