import { join } from 'node:path';

// Windows ships libarchive as tar.exe. Use its absolute path so Git Bash
// cannot select GNU tar, which does not read ZIP files.
export const archiveTar = process.platform === 'win32'
  ? join(process.env.SystemRoot, 'System32', 'tar.exe')
  : 'tar';
