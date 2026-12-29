import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { DaemonRelease } from '@lucidity/shared';
import { DesktopDaemonSetup, DaemonSetupManifestSchema } from '../src/daemonSetup.js';
import { validateRuntimePackage } from '../../daemon/dist/updates/installer.js';

const absolute = z.string().refine(path.isAbsolute, 'Use absolute source paths');
const configSchema = z.object({
  metadata: DaemonSetupManifestSchema.omit({ files: true }),
  runtimeDirectory: absolute, npmDirectory: absolute, nodeBinary: absolute, nodeLicense: absolute,
}).strict();
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
};

type SetupFiles = Omit<z.infer<typeof configSchema>, 'metadata'>;

/** Copy a prepared runtime and toolchain into the layout consumed by setup assembly. */
export async function copyDaemonSetupInputs(config: SetupFiles, release: DaemonRelease,
  platform: string, destination: string) {
  const runtime = await realpath(config.runtimeDirectory), npm = await realpath(config.npmDirectory);
  await validateRuntimePackage(runtime, release);
  const receipt = JSON.parse(await readFile(path.join(runtime, '.lucidity-release.json'), 'utf8'));
  if (!isDeepStrictEqual(receipt, release)) throw Error('Use a prepared runtime matching the bootstrap release.');
  const npmPackage = JSON.parse(await readFile(path.join(npm, 'package.json'), 'utf8'));
  if (npmPackage.name !== 'npm') throw Error('Expected an installed npm distribution.');
  for (const file of [path.join(npm, 'LICENSE'), path.join(runtime, 'LICENSE')])
    if (!(await stat(file)).isFile()) throw Error('Runtime licenses are required.');

  const parent = await realpath(path.dirname(path.resolve(destination)));
  const output = path.join(parent, path.basename(destination));
  if ([runtime, npm].some(root => inside(root, output) || inside(output, root)))
    throw Error('Output must be separate from runtime inputs.');
  // Exclusive creation preserves an existing payload, including an interrupted build.
  await mkdir(output, { mode: 0o700 });
  const files: Record<string, string> = {};
  const names = new Set<string>();
  let bytes = 0;
  const copy = async (source: string, relative: string, executable = false) => {
    if (relative.split('/').some(part => !/^[a-zA-Z0-9_@.+-]+$/.test(part) || part === '.' || part === '..'
      || /^(?:\.git|\.npmrc|\.env.*)$/i.test(part) || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) || /\.(p8|p12|key)$/i.test(relative))
      throw Error(`Unsafe payload path: ${relative}`);
    const key = relative.toLowerCase();
    if (names.has(key) || names.size >= 20000) throw Error('Duplicate or oversized payload inventory.');
    names.add(key);
    const info = await stat(source);
    if (!info.isFile() || (bytes += info.size) > 2 * 1024 ** 3) throw Error('Payload must contain bounded regular files.');
    const content = await readFile(source);
    const target = path.join(output, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { flag: 'wx', mode: executable || (info.mode & 0o111) ? 0o755 : 0o644 });
    files[relative] = digest(content);
  };
  const trees = async () => {
    type Entry = { root: string; source: string; relative: string; ancestors: Set<string> };
    const queue: Entry[] = [];
    const children = async (root: string, source: string, relative: string, ancestors: Set<string>) => {
      for (const name of (await readdir(source)).sort()) {
        // Do not copy npm's local configuration or generated command shims.
        if ((relative === 'npm' && name === '.npmrc') || (name === '.bin' && path.basename(source) === 'node_modules')) continue;
        queue.push({ root, source: path.join(source, name), relative: `${relative}/${name}`, ancestors });
      }
    };
    await children(runtime, runtime, 'lucidity', new Set([runtime]));
    await children(npm, npm, 'npm', new Set([npm]));
    let failed = false;
    const worker = async () => {
      try {
        while (!failed && queue.length) {
          const entry = queue.shift()!;
          const resolved = await realpath(entry.source);
          if (!inside(entry.root, resolved)) throw Error(`Dependency link escapes its source: ${entry.relative}`);
          const info = await stat(resolved);
          if (!info.isDirectory()) { await copy(resolved, entry.relative); continue; }
          if (entry.ancestors.has(resolved) || entry.ancestors.size >= 100) throw Error('Dependency link cycle or excessive nesting.');
          await children(entry.root, resolved, entry.relative, new Set([...entry.ancestors, resolved]));
        }
      } catch (error) { failed = true; throw error; }
    };
    // Wait for every in-flight copy before removing a failed output directory.
    const results = await Promise.allSettled(Array.from({ length: 8 }, worker));
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  };
  try {
    const node = platform.startsWith('win32-') ? 'node.exe' : 'node';
    await copy(await realpath(config.nodeBinary), node, true);
    await copy(await realpath(config.nodeLicense), 'node-LICENSE');
    await trees();
    return { directory: output, bytes, files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) };
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

/** Assemble reviewed local inputs only. No downloads, service changes or publication. */
export async function prepareDaemonSetup(input: unknown, destination: string) {
  const config = configSchema.parse(input);
  const { directory: output, files, bytes } = await copyDaemonSetupInputs(config,
    config.metadata.bootstrap.release, config.metadata.platform, destination);
  try {
    const manifest = DaemonSetupManifestSchema.parse({ ...config.metadata, files });
    // A crashed assembly has no manifest and cannot be consumed by the installer.
    await writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    const verified = await new DesktopDaemonSetup({ payload: output, retained: '', managed: '',
      apiUrl: manifest.apiUrl, target: manifest.platform,
      view: () => ({ auth: 'signed-out', connected: false, presence: null }) }).verifyPayload();
    return { directory: output, manifestSha256: verified.id, files: Object.keys(files).length, bytes };
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}
