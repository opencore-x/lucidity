const launchKeys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
  'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
// The hosted comparison reproduced the timeout with this key removed.
export const windowsSchedulerKeys = ['USERDOMAIN'];

export function desktopProcessEnv(source = process.env, platform = process.platform) {
  const keys = platform === 'win32' ? [...launchKeys, ...windowsSchedulerKeys] : launchKeys;
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
}
