import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { create } from 'tar';
import { DaemonReleaseSchema, DaemonRuntimeArchiveSchema, type DaemonRelease } from '@lucidity/shared';
import type { UpdateBootstrap } from './bootstrapConfig.js';
import { copyBundledRuntime } from './bundledRuntime.js';
import { validateAssembledRuntime } from './assembledRuntime.js';
import { validateRuntimePackage } from './installer.js';

/** Build on the target OS/CPU from the same verified, flattened inputs used by the desktop installer. */
export async function packDaemonRuntime(bundle: NonNullable<UpdateBootstrap['bundledRuntime']>, release: DaemonRelease,
  archiveUrl: string, destination: string) {
  DaemonReleaseSchema.parse(release);
  DaemonRuntimeArchiveSchema.parse({ archiveUrl, bytes: 1, integrity: `sha512-${Buffer.alloc(64).toString('base64')}` });
  if (!isAbsolute(destination)) throw Error('Use an absolute archive output path');
  const parent = await realpath(dirname(destination));
  const source = await realpath(bundle.directory), within = relative(source, parent);
  if (!within || (!isAbsolute(within) && within !== '..' && !within.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)))
    throw Error('Archive output must be outside the verified bundle');
  const output = join(parent, relative(dirname(destination), destination));
  if (resolve(destination) !== output) throw Error('Archive output parent must be canonical');
  const staging = await mkdtemp(join(parent, '.pack-runtime-'));
  try {
    const runtime = join(staging, 'package');
    await mkdir(runtime, { mode: 0o700 });
    await copyBundledRuntime(bundle, release, runtime, AbortSignal.timeout(15 * 60_000));
    await validateRuntimePackage(runtime, release);
    await rm(join(runtime, '.lucidity-release.json'));
    const platform = `${process.platform}-${process.arch}` as DaemonRelease['platforms'][number];
    await writeFile(join(runtime, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version: release.version, platform }), { mode: 0o600 });
    await validateAssembledRuntime(runtime, release);
    // Explicit sorted files avoid directory enumeration changing archive identity.
    const files: string[] = [];
    const visit = async (dir: string, prefix: string) => {
      for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        if (entry.isDirectory()) await visit(join(dir, entry.name), `${prefix}${entry.name}/`);
        else files.push(`${prefix}${entry.name}`);
      }
    };
    await visit(runtime, 'package/');
    const archive = join(staging, 'runtime.tgz');
    await create({ cwd: staging, file: archive, gzip: true, portable: true, mtime: new Date(0) }, files);
    const hash = createHash('sha512');
    for await (const bytes of createReadStream(archive)) hash.update(bytes);
    const artifact = DaemonRuntimeArchiveSchema.parse({ archiveUrl, bytes: (await stat(archive)).size,
      integrity: `sha512-${hash.digest('base64')}` });
    // Atomic and exclusive: never overwrite an existing artifact or publish a partial copy.
    await link(archive, output);
    return { platform, artifact, output, release };
  } finally { await rm(staging, { recursive: true, force: true }); }
}
