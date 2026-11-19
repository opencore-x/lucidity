/** Run the production menu, preload and renderer together in an isolated Electron profile. */
import { build } from 'esbuild';
import electron from 'electron';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-tasks-'));
try {
  const entry = path.join(directory, 'fixture.cjs');
  await build({
    entryPoints: [path.join(root, 'scripts/tasks-fixture.mjs')],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(
    electron,
    [entry, root, directory, ...process.argv.slice(2)],
    { env, stdio: 'inherit' },
  );
  const timeout = setTimeout(() => child.kill(), 180_000);
  try {
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => resolve(code));
    });
    if (result !== 0) throw Error(`Tasks check exited with ${result}`);
  } finally {
    clearTimeout(timeout);
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
