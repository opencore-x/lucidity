const launchKeys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
  'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];

export function desktopProcessEnv(source = process.env) {
  return Object.fromEntries(launchKeys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
}
