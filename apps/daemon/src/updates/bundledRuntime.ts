import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DaemonReleaseSchema, type DaemonRelease } from '@lucidity/shared';
import type { UpdateBootstrap } from './bootstrapConfig.js';
import { owned } from './installationStore.js';

const pathSchema = z.string().min(1).max(240).refine(value => value.split('/').every(part =>
  /^[a-zA-Z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..' && !/[. ]$/.test(part)
  && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)));
const manifestSchema = z.object({
  schema: z.literal(1), platform: z.string(),
  bootstrap: z.object({ release: DaemonReleaseSchema }),
  files: z.record(pathSchema, z.string().regex(/^[a-f0-9]{64}$/))
    .refine(files => Object.keys(files).length > 0 && Object.keys(files).length <= 20000),
});

async function bundledInventory(bundle: NonNullable<UpdateBootstrap['bundledRuntime']>, release: DaemonRelease) {
  const root = bundle.directory;
  await owned(root, true);
  if (await realpath(root) !== root) throw Error('Bundled runtime root must be canonical');
  const manifestPath = join(root, 'manifest.json');
  if ((await owned(manifestPath, false)).size > 4 * 1024 ** 2) throw Error('Bundled runtime inventory is too large');
  const raw = await readFile(manifestPath);
  if (createHash('sha256').update(raw).digest('hex') !== bundle.manifestSha256)
    throw Error('Bundled runtime inventory differs from the desktop payload');
  const manifest = manifestSchema.parse(JSON.parse(raw.toString('utf8')));
  if (manifest.platform !== `${process.platform}-${process.arch}` || !isDeepStrictEqual(manifest.bootstrap.release, release))
    throw Error('Bundled runtime differs from the bootstrap release or platform');
  return manifest.files;
}

export async function retainedSupervisorNode(config: UpdateBootstrap, supervisorEntry?: string) {
  if (!config.bundledRuntime) return process.execPath;
  const bundle = config.bundledRuntime;
  const files = await bundledInventory(bundle, config.release);
  const relative = process.platform === 'win32' ? 'node.exe' : 'node';
  const node = join(bundle.directory, relative);
  const info = await owned(node, false);
  if (!files[relative] || await realpath(node) !== node || info.size > 256 * 1024 ** 2)
    throw Error('Retained supervisor Node is missing from the verified desktop payload.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(node)) hash.update(chunk);
  if (hash.digest('hex') !== files[relative]) throw Error('Retained supervisor Node failed desktop payload verification.');
  if (supervisorEntry) {
    const expected = files['lucidity/dist/updateService.js'];
    const entry = await owned(supervisorEntry, false);
    if (!expected || await realpath(supervisorEntry) !== supervisorEntry || entry.size > 16 * 1024 ** 2)
      throw Error('Installed supervisor is missing from the verified desktop payload.');
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(supervisorEntry)) digest.update(chunk);
    if (digest.digest('hex') !== expected) throw Error('Installed supervisor failed desktop payload verification.');
  }
  return node;
}

/** The signed desktop supplies this digest. A local receipt alone does not authenticate bundled bytes. */
export async function copyBundledRuntime(bundle: NonNullable<UpdateBootstrap['bundledRuntime']>,
  release: DaemonRelease, destination: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const files = await bundledInventory(bundle, release);
  for (const file of ['package.json', 'npm-shrinkwrap.json', '.lucidity-release.json', 'bin/lucidity.js', 'dist/index.js', 'dist/updateService.js'])
    if (!files[`lucidity/${file}`]) throw Error('Bundled runtime inventory is incomplete');
  const names = new Set<string>();
  let total = 0;
  for (const [relative, hash] of Object.entries(files)) {
    const key = relative.toLowerCase();
    if (names.has(key)) throw Error('Bundled runtime inventory has colliding paths');
    names.add(key);
    if (!relative.startsWith('lucidity/')) continue;
    if (relative.split('/').some(part => /^(?:\.git|\.npmrc|\.env.*)$/i.test(part)) || /\.(p8|p12|key)$/i.test(relative))
      throw Error('Bundled runtime contains private configuration');
    signal.throwIfAborted();
    const source = join(bundle.directory, relative), info = await owned(source, false);
    if (await realpath(source) !== source || (total += info.size) > 2 * 1024 ** 3)
      throw Error('Bundled runtime contains links or exceeds size limit');
    const bytes = await readFile(source);
    if (bytes.length !== info.size || createHash('sha256').update(bytes).digest('hex') !== hash)
      throw Error('Bundled runtime file failed verification');
    const target = join(destination, relative.slice('lucidity/'.length));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { flag: 'wx', mode: info.mode & 0o111 ? 0o700 : 0o600 });
  }
  signal.throwIfAborted();
}
