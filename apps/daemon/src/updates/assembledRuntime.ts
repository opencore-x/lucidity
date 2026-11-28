import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { DaemonRelease } from '@lucidity/shared';

/** Called after package/lock validation and safe extraction of authenticated bytes. */
export async function validateAssembledRuntime(directory: string, release: DaemonRelease): Promise<void> {
  const metadata = join(directory, '.lucidity-runtime.json');
  if ((await stat(metadata)).size > 1024) throw Error('Runtime platform marker is oversized');
  const marker = JSON.parse(await readFile(metadata, 'utf8'));
  if (marker.schema !== 1 || marker.platform !== `${process.platform}-${process.arch}` || marker.version !== release.version)
    throw Error('Complete runtime differs from the requested version or platform');
  const lock = JSON.parse(await readFile(join(directory, 'npm-shrinkwrap.json'), 'utf8'));
  for (const [path, entry] of Object.entries(lock.packages) as [string, any][]) {
    if (!path || entry.dev) continue;
    let manifest;
    try { manifest = JSON.parse(await readFile(join(directory, path, 'package.json'), 'utf8')); }
    catch (error) {
      if (entry.optional && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw Error(`Complete runtime is missing a locked dependency: ${path}`, { cause: error });
    }
    if (entry.version && manifest.version !== entry.version) throw Error(`Complete runtime dependency version differs: ${path}`);
  }
  for (const name of Object.keys(lock.packages[''].dependencies ?? {})) {
    if (!/^(@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]+$/.test(name)) throw Error('Invalid runtime dependency name');
    const installed = join(directory, 'node_modules', name, 'package.json');
    if (!(await stat(installed)).isFile()) throw Error(`Complete runtime is missing a required dependency: ${name}`);
  }
  for (const file of ['bin/lucidity.js', 'dist/index.js', 'dist/updateService.js'])
    if (!(await stat(join(directory, file))).isFile()) throw Error(`Complete runtime is missing entry point: ${file}`);
}
