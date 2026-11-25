import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DaemonPlatformSchema, DaemonReleaseSchema, DaemonRuntimeArchiveSchema } from '@lucidity/shared';

const configSchema = z.object({
  release: DaemonReleaseSchema,
  sourceArchive: z.string().refine(isAbsolute),
  runtimes: z.array(z.object({
    platform: DaemonPlatformSchema, artifact: DaemonRuntimeArchiveSchema,
    output: z.string().refine(isAbsolute), release: DaemonReleaseSchema,
  }).strict()).min(1).max(6),
}).strict();

/** Assemble only verified local artifacts. This does not sign, upload or enroll computers. */
export async function assembleDaemonRelease(input: unknown, destination: string) {
  const config = configSchema.parse(input), source = config.release;
  if (source.runtimeArchives) throw Error('Start from the original source declaration');
  const platforms = config.runtimes.map(runtime => runtime.platform);
  if (new Set(platforms).size !== platforms.length || platforms.length !== source.platforms.length
    || source.platforms.some(platform => !platforms.includes(platform)))
    throw Error('Supply exactly one runtime archive for every declared platform');
  for (const runtime of config.runtimes)
    if (!isDeepStrictEqual(runtime.release, source)) throw Error('Runtime archives must share the exact source declaration');
  const release = DaemonReleaseSchema.parse({ ...source, runtimeArchives: Object.fromEntries(
    config.runtimes.map(runtime => [runtime.platform, runtime.artifact])) });
  if (new Set(config.runtimes.map(runtime => runtime.artifact.archiveUrl)).size !== platforms.length)
    throw Error('Each platform must have a distinct immutable archive URL');
  const output = join(await realpath(dirname(resolve(destination))), basename(resolve(destination)));
  // Exclusive creation also preserves any existing or interrupted candidate.
  await mkdir(output, { mode: 0o700 });
  try {
    const artifacts: Record<string, string> = {};
    const entries = [{ identity: source.version, name: `lucidity-${source.version}-source.tgz`,
      path: config.sourceArchive, artifact: source }, ...config.runtimes.map(runtime => ({
      identity: `${source.version}:${runtime.platform}`, name: `lucidity-${source.version}-${runtime.platform}.tgz`,
      path: runtime.output, artifact: runtime.artifact }))];
    for (const entry of entries) {
      if (!(await stat(entry.path)).isFile() || (await stat(entry.path)).size !== entry.artifact.bytes)
        throw Error(`Archive size differs for ${entry.identity}`);
      const target = join(output, entry.name);
      await copyFile(entry.path, target);
      const hash = createHash('sha512'); let bytes = 0;
      for await (const chunk of createReadStream(target)) { bytes += chunk.length; hash.update(chunk); }
      if (bytes !== entry.artifact.bytes || `sha512-${hash.digest('base64')}` !== entry.artifact.integrity)
        throw Error(`Archive integrity differs for ${entry.identity}`);
      artifacts[entry.identity] = target;
    }
    await writeFile(join(output, 'artifacts.json'), `${JSON.stringify(artifacts, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    // Written last: an interrupted candidate cannot be mistaken for a completed release.
    await writeFile(join(output, 'release.json'), `${JSON.stringify(release, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    return { directory: output, release, artifacts };
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
}
