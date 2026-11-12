import { cp } from 'node:fs/promises';

// Resolve from this script so resource packaging also works in Windows shells
// and when invoked from outside the daemon directory.
for (const directory of ['assets', 'skills']) {
  await cp(new URL(`../${directory}/`, import.meta.url), new URL(`../dist/${directory}/`, import.meta.url), {
    recursive: true,
  });
}
