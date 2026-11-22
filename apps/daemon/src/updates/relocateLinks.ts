import { lstat, readdir, readlink, realpath, stat, symlink, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, toNamespacedPath } from 'node:path';
import { inspectTree } from './installationStore.js';

/** npm creates absolute Windows junctions. Retarget them before atomic publication. */
export async function relocateRuntimeLinks(source: string, destination: string): Promise<void> {
  // Validate every link before making any temporarily dangling publication links.
  await inspectTree(source);
  const links: Array<{ path: string; target: string; type: 'junction' | 'dir' | 'file' }> = [];
  async function visit(path: string): Promise<void> {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      if (!isAbsolute(await readlink(path))) return;
      const target = await realpath(path);
      const directory = (await stat(path)).isDirectory();
      links.push({ path, target: join(destination, relative(toNamespacedPath(source), toNamespacedPath(target))),
        type: directory ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file' });
    } else if (info.isDirectory()) {
      for (const name of await readdir(path)) await visit(join(path, name));
    }
  }
  await visit(source);
  for (const link of links) {
    await unlink(link.path);
    await symlink(link.target, link.path, link.type);
  }
}
