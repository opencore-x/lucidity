import { join } from 'node:path';

// Windows ships libarchive as tar.exe. Use its absolute path so Git Bash
// cannot select GNU tar, which does not read ZIP files.
export const archiveTar = process.platform === 'win32'
  ? join(process.env.SystemRoot, 'System32', 'tar.exe')
  : 'tar';

export function zipCommand(zip, entry) {
  const windows = process.platform === 'win32';
  const list = windows ? '-tf' : '-Z1';
  const extract = windows ? '-xOf' : '-p';
  return [windows ? archiveTar : 'unzip', entry ? [extract, zip, entry] : [list, zip]];
}
